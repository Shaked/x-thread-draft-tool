// Reading and sealing draft values for a caller (E273 tasks H13a2, #677, and H13b, #389; design note #389, sections 2 to 6).
// A value is read as sealed only if it matches the sealed pattern AND its owner has a user key with that key_no, until the
// cutover (`data_key_masters.sealing_on_since` set). Writes are sealed once the sealing gate (sealingGate) has passed here.
import { createHash } from 'node:crypto'
import { query } from './db.js'
import { HttpError } from './http.js'
import { logError } from './log-error.js'
import {
  DataCryptoError, collisionScan, loadMasters, looksSealed, macOf, newUserKeyBytes, openUserKey, openUserKeys, ownerOf, readValue, seal, wrapUserKey
} from './data-crypto.js'

/**
 * Two columns for an auth statement that already selects the user (`userIdSql` is the SQL of the user's id): the caller's
 * active (highest key_no) wrapped user key, and whether the cutover happened. They ride in the statement that finds the caller,
 * so they cost no round trip. `dataKeysOf(row)` turns them into `caller.dataKeys`.
 */
export const dataKeyColumns = (userIdSql) =>
  `(select to_jsonb(k) from (select key_no, master_no, wrapped from user_data_keys where user_id = ${userIdSql} order by key_no desc limit 1) k) as data_key,
   exists(select 1 from data_key_masters where sealing_on_since is not null) as cutover`

export const dataKeysOf = (row) => ({ active: row.data_key ?? null, cutover: row.cutover === true })

const SEALED_PREFIX = 'xenc1:'

/**
 * Preview only (#770): Preview has its own master, and its database is a copy of Production data. A user key wrapped under
 * a master this environment does not have is never opened there: its values read as "could not be opened", and the next
 * write makes a fresh user key under the active master. Outside Preview a missing master fails closed (503) as before.
 */
const previewOwnMaster = () => process.env.VERCEL_ENV === 'preview'

/** Every draft field that can be sealed: [value, where] pairs of one draft (title, then each post's text and embeddedTweet). */
function fieldsOf(uid, draftId, title, posts) {
  const fields = [[title, { userId: uid, draftId, postId: '', field: 'title' }]]
  if (Array.isArray(posts)) {
    for (const post of posts) {
      if (post === null || typeof post !== 'object') continue
      const postId = typeof post.id === 'string' ? post.id : ''
      for (const field of ['text', 'embeddedTweet']) fields.push([post[field], { userId: uid, draftId, postId, field }])
    }
  }
  return fields
}

// The opened active user key of a session, once sealing opened it: a later read in the same request opens nothing again.
const OPENED = Symbol('opened user key')

/** The keys of the caller's user for the key numbers in `numbers`: from the auth statement when it is the active key, else one statement. */
async function keysFor(session, numbers, run) {
  const known = session.dataKeys
  const opened = session[OPENED]
  if (opened && numbers.every((no) => no === opened.keyNo)) return { keys: new Map([[opened.keyNo, opened]]), cutover: known?.cutover === true, unreadable: new Set() }
  let rows
  let cutover
  if (known && known.active && numbers.every((no) => no === known.active.key_no)) {
    rows = [known.active]
    cutover = known.cutover
  } else {
    const { rows: found } = await run(
      `select exists(select 1 from data_key_masters where sealing_on_since is not null) as cutover,
              coalesce((select jsonb_agg(to_jsonb(k)) from (select key_no, master_no, wrapped from user_data_keys where user_id = $1) k), '[]'::jsonb) as keys`,
      [session.uid]
    )
    rows = found[0].keys
    cutover = found[0].cutover === true
  }
  // No key row and not the cutover: every sealed-looking value is an old plain value, so no master is needed to read it.
  rows = rows.filter((row) => numbers.includes(row.key_no)) // an unrelated damaged key must not make this value unreadable
  if (rows.length === 0) return { keys: new Map(), cutover, unreadable: new Set() }
  let masters
  try {
    ;({ masters } = await loadMasters())
  } catch (error) {
    throw new DataCryptoError(503, error.message) // a bad master value: the message names the variable, never the value
  }
  const foreign = previewOwnMaster() ? rows.filter((row) => !masters.has(row.master_no)) : []
  const keys = await openUserKeys(masters, session.uid, rows.filter((row) => !foreign.includes(row)))
  return { keys, cutover, unreadable: new Set(foreign.map((row) => row.key_no)) }
}

/** A route answer for a value that does not read: the status of the crypto error, a text with no key and no value. */
function refusal(error, session, owner = 'draft') {
  if (!(error instanceof DataCryptoError)) return error
  logError(`[data-keys] a value of user ${session.uid} did not read: ${error.message}`, error)
  return new HttpError(error.status, error.status === 503 ? `${owner === 'rule' ? 'Rules' : owner === 'marker' ? 'Markers' : 'Drafts'} are briefly unavailable` : `This ${owner} could not be opened`)
}

/**
 * Opens every sealed value of `items` = [[value, where], ...] for `session`; resolves to the plain values in the same order.
 * The common case, no value that looks sealed, returns at once with no statement and no master.
 */
export async function readValues(session, items, run = query) {
  const sealed = items.filter(([value]) => looksSealed(value))
  if (sealed.length === 0) return items.map(([value]) => value)
  try {
    const { keys, cutover, unreadable } = await keysFor(session, [...new Set(sealed.map(([value]) => Number(value.split(':')[1])))], run)
    return await Promise.all(
      items.map(async ([value, where]) => {
        if (looksSealed(value) && unreadable.has(Number(value.split(':')[1]))) throw new DataCryptoError(500, `The ${where.field} of this ${ownerOf(where.field)} could not be opened`)
        return readValue(value, where, { keys, cutover })
      })
    )
  } catch (error) {
    throw refusal(error, session, ownerOf(sealed[0][1].field))
  }
}

/** The draft with its title and post texts opened (the same object when nothing in it looks sealed). `draft` needs id, title and posts. */
/** `run` is the query function: inside a transaction pass its own, since the pool has one connection and the transaction holds it. */
export async function openDraft(session, draft, run = query) {
  if (!draft || (!JSON.stringify([draft.title, draft.posts]).includes(SEALED_PREFIX))) return draft
  const fields = fieldsOf(session.uid, draft.id, draft.title, draft.posts)
  const plain = await readValues(session, fields, run)
  // fieldsOf gave two entries (text, embeddedTweet) for every post that is an object, in order.
  let at = 1
  const posts = Array.isArray(draft.posts)
    ? draft.posts.map((post) => {
        if (post === null || typeof post !== 'object') return post
        const [text, embeddedTweet] = [plain[at], plain[at + 1]]
        at += 2
        return { ...post, ...(post.text !== undefined ? { text } : {}), ...(post.embeddedTweet !== undefined ? { embeddedTweet } : {}) }
      })
    : draft.posts
  return { ...draft, title: plain[0], posts }
}

/** A revision state: its title and its bodies (version key -> post object; the post's own id is `body.id`), opened. Same objects when nothing looks sealed. */
export async function openState(session, draftId, title, bodies, run = query) {
  if (!JSON.stringify([title, bodies]).includes(SEALED_PREFIX)) return { title, bodies }
  const ids = Object.keys(bodies ?? {}).filter((id) => bodies[id] !== null && typeof bodies[id] === 'object')
  const items = [[title, { userId: session.uid, draftId, postId: '', field: 'title' }]]
  for (const id of ids) for (const field of ['text', 'embeddedTweet']) items.push([bodies[id][field], { userId: session.uid, draftId, postId: typeof bodies[id].id === 'string' ? bodies[id].id : '', field }])
  const plain = await readValues(session, items, run)
  const opened = { ...bodies }
  ids.forEach((id, i) => {
    opened[id] = { ...bodies[id], ...(bodies[id].text !== undefined ? { text: plain[1 + 2 * i] } : {}), ...(bodies[id].embeddedTweet !== undefined ? { embeddedTweet: plain[2 + 2 * i] } : {}) }
  })
  return { title: plain[0], bodies: opened }
}

/** The id as Postgres prints a uuid (lower case). The associated data holds the exact id string, so a request in upper case must not change it. */
export const canonicalId = (id) => String(id).toLowerCase()

// ---- Sealing new writes (H13b) -----------------------------------------------------------------------------------

const MASTER_PREFIX = 'DRAFT_MASTER_KEY_'
const UNAVAILABLE = 'Drafts are briefly unavailable'
const masterNames = () => Object.keys(process.env).filter((name) => name.startsWith(MASTER_PREFIX) && process.env[name])
/** A hash of the master variables as set now: the gate is worked out again when they change (tests; a new deployment). */
const masterEnvKey = () => createHash('sha256').update(JSON.stringify(masterNames().sort().map((name) => [name, process.env[name]]))).digest('hex')

let gate = null // { envKey, state: Promise<{ on, cutover, failClosed, reason, badMaster?, masters, active }> }
let warnedNoMaster = false

/** Forget the gate (tests: each one sets its own master variables and database). */
export function resetSealingGate() {
  gate = null
  warnedNoMaster = false
}

function warnNoMaster() {
  if (warnedNoMaster) return
  warnedNoMaster = true
  console.warn('[data-keys] DRAFT_MASTER_KEY_1 is not set: new draft text is stored plain')
}

/**
 * The sealing gate of this environment (design note 2.1, 2.3, 6), worked out once per function instance:
 * - no master and no cutover: off, plain writes, a warning that names DRAFT_MASTER_KEY_1;
 * - a master value that is not a key and no cutover: off the same way (`badMaster`), the warning names the variable;
 * - a master value that is not a key after the cutover, or whose fingerprint differs from the stored one: fail closed
 *   (503), no key made;
 * - no master after the cutover: fail closed;
 * - else each new master number's fingerprint is stored; before the cutover the collision scan must read 0, and then
 *   `sealing_on_since` is written (once, never cleared). A count above 0 keeps writes plain.
 */
async function workOutGate(run) {
  const { rows } = await run('select master_no, fingerprint, sealing_on_since from data_key_masters order by master_no')
  const cutover = rows.some((row) => row.sealing_on_since !== null)
  const off = (reason, failClosed) => {
    if (failClosed) logError(`[data-keys] sealing fails closed: ${reason}`, new Error('sealing gate'))
    else console.warn(`[data-keys] sealing is off: ${reason}`)
    return { on: false, cutover, failClosed, reason }
  }
  let loaded
  try {
    loaded = await loadMasters()
  } catch (error) {
    // The message names the variable, never its value. Before the cutover a bad value acts like no value (design note 6,
    // row 1; #758): writes stay plain and no cutover is made. After the cutover it fails closed.
    if (cutover) return off(error.message, true)
    return { ...off(error.message, false), badMaster: true }
  }
  if (loaded.active === null) {
    if (cutover) return off('DRAFT_MASTER_KEY_1 is not set, and this database already holds sealed drafts', true)
    warnNoMaster()
    return { on: false, cutover, failClosed: false, reason: 'DRAFT_MASTER_KEY_1 is not set' }
  }
  const mismatch = (stored) => [...loaded.masters.values()].find((m) => stored.some((row) => row.master_no === m.no && row.fingerprint !== m.fingerprint))
  let wrong = mismatch(rows)
  if (wrong) return off(`DRAFT_MASTER_KEY_${wrong.no} does not match the key this database was set up with`, true)
  const fresh = [...loaded.masters.values()].filter((m) => !rows.some((row) => row.master_no === m.no))
  if (fresh.length) {
    // Two instances may start at once: the first fingerprint stored wins, and the other one then sees a mismatch.
    await run(
      `insert into data_key_masters (master_no, fingerprint) select * from unnest($1::int[], $2::text[]) on conflict (master_no) do nothing`,
      [fresh.map((m) => m.no), fresh.map((m) => m.fingerprint)]
    )
    wrong = mismatch((await run('select master_no, fingerprint from data_key_masters')).rows)
    if (wrong) return off(`DRAFT_MASTER_KEY_${wrong.no} does not match the key this database was set up with`, true)
  }
  if (!cutover) {
    const scan = await collisionScan(run)
    // The scan also counts real sealed values: another instance may have cut over (and sealed a write) since the read
    // above. Only a count above 0 with still no cutover keeps writes plain; a cutover in between means seal.
    if (scan.total !== 0 && !(await cutoverNow(run))) return off(`the collision scan found ${scan.total} stored plain values that look sealed; an owner decision is needed`, false)
    // The 400 rule for look-alikes is live, so no new one appears between the scan and this write.
    if (scan.total === 0) await run(
      `update data_key_masters set sealing_on_since = now()
        where master_no = $1 and sealing_on_since is null and not exists (select 1 from data_key_masters where sealing_on_since is not null)`,
      [loaded.active]
    )
  }
  return { on: true, cutover: true, failClosed: false, reason: null, masters: loaded.masters, active: loaded.active }
}

/**
 * The gate for one request. `cutover` is what the caller's auth statement read (undefined when it read none): a gate
 * worked out before another instance's cutover is worked out again, so this instance never keeps writing plain after it.
 */
const cutoverNow = async (run) =>
  (await run('select exists(select 1 from data_key_masters where sealing_on_since is not null) as cutover')).rows[0].cutover === true

export async function sealingGate(run = query, cutover = undefined) {
  const envKey = masterEnvKey()
  if (gate && gate.envKey === envKey) {
    const state = await gate.state.catch(() => null)
    // A caller whose auth statement read no cutover flag (the CI identity, an upload link): a gate that is not cut over
    // is checked against the database first (one statement), so it is never reused after another instance's cutover.
    const known = cutover === undefined && state && !state.cutover ? await cutoverNow(run) : cutover
    if (state && (known === undefined || state.cutover === known)) return state
  }
  const state = workOutGate(run)
  gate = { envKey, state }
  state.catch(() => {
    if (gate?.state === state) gate = null // a failed statement is tried again on the next write
  })
  return state
}

/**
 * The caller's user key, opened, to seal a write; null when writes stay plain here. The common case (no master variable
 * and no cutover read by the auth statement) runs no statement. Fails closed with a 503 where the gate says so. The first
 * sealed write of a user makes the user key: one statement, once; two first writes at once share one key.
 */
export async function sealerFor(session, run = query) {
  if (session[OPENED]) return session[OPENED]
  const known = session.dataKeys
  if (masterNames().length === 0 && known && known.cutover === false) {
    warnNoMaster()
    return null
  }
  const state = await sealingGate(run, known?.cutover)
  if (state.failClosed) throw new HttpError(503, UNAVAILABLE)
  if (!state.on) return null
  try {
    let active = known?.active ?? (await userKeyRow(session.uid, state, run))
    if (previewOwnMaster() && !state.masters.has(active.master_no)) active = await userKeyRow(session.uid, state, run, active.key_no + 1)
    const keys = await openUserKey(state.masters, { ...active, userId: session.uid })
    session.dataKeys = { active, cutover: true }
    Object.defineProperty(session, OPENED, { value: keys, configurable: true })
    return keys
  } catch (error) {
    throw refusal(error, session)
  }
}

/**
 * The user's active key row, made (key `keyNo`, wrapped under the active master) when the user has no such key: key 1 for a
 * user with none, the next number for a Preview user whose key is under a master Preview does not have (#770).
 */
export async function userKeyRow(uid, state, run, keyNo = 1) {
  const bytes = newUserKeyBytes()
  const wrapped = await wrapUserKey(state.masters.get(state.active), { userId: uid, keyNo }, bytes)
  bytes.fill(0)
  const { rows } = await run(
    `with made as (insert into user_data_keys (user_id, key_no, master_no, wrapped) values ($1, $4, $2, $3)
                   on conflict (user_id, key_no) do nothing returning key_no, master_no, wrapped)
     select key_no, master_no, wrapped from made
     union all (select key_no, master_no, wrapped from user_data_keys where user_id = $1 and key_no >= $4 and not exists (select 1 from made) order by key_no desc limit 1)`,
    [uid, state.active, wrapped, keyNo]
  )
  if (rows[0]) return rows[0]
  // Another write committed this key after this statement began (its snapshot sees only older keys): read it now.
  const { rows: found } = await run('select key_no, master_no, wrapped from user_data_keys where user_id = $1 order by key_no desc limit 1', [uid])
  if (!found[0]) throw new DataCryptoError(503, 'The user key could not be made')
  return found[0]
}

/**
 * One value to store: `plain` sealed with `keys`, or a stored string kept as it is when it holds the same text, so an
 * unchanged field keeps its string byte for byte. Any candidate may give a sealed string whose MAC matches; only the
 * first (the draft row as it is now) may give a plain one equal to it, so a restore never writes back an old plain value.
 */
async function sealedValue(keys, where, plain, kept) {
  if (typeof plain !== 'string') return plain
  for (const [i, stored] of kept.entries()) {
    if (i === 0 && stored === plain && !looksSealed(stored)) return stored
    if (looksSealed(stored)) {
      const [, no, mac] = stored.split(':')
      if (Number(no) === keys.keyNo && mac === (await macOf(keys, where, plain))) return stored
    }
  }
  return seal(keys, where, plain)
}

/**
 * The title and posts of one draft as they are stored: every string title, post text and embedded tweet sealed with
 * `keys` (null: returned as given). `stored` is a list of { title, posts } as stored (the draft row, a revision state):
 * a field whose text is the same as there keeps that string. `title` undefined or null stays as it is.
 */
export async function sealDraft(keys, uid, draftId, { title, posts }, stored = []) {
  if (!keys) return { title, posts }
  const at = (postId, field) => ({ userId: uid, draftId, postId, field })
  // One entry per candidate, in order (undefined where it has no such post), so the first stays the current draft row.
  const storedPost = (id) => stored.map((s) => (Array.isArray(s?.posts) ? s.posts.find((p) => p && typeof p === 'object' && p.id === id) : undefined))
  const sealedTitle = typeof title === 'string' ? await sealedValue(keys, at('', 'title'), title, stored.map((s) => s?.title)) : title
  const sealedPosts = Array.isArray(posts)
    ? await Promise.all(
        posts.map(async (post) => {
          if (post === null || typeof post !== 'object' || typeof post.id !== 'string') return post
          const before = storedPost(post.id)
          const out = { ...post }
          // A blank embed is stored as null: a read shows it as null, and a sealed blank would not compare equal in SQL.
          if (typeof post.embeddedTweet === 'string' && /^\s*$/.test(post.embeddedTweet)) out.embeddedTweet = null
          for (const field of ['text', 'embeddedTweet']) {
            if (typeof out[field] === 'string') out[field] = await sealedValue(keys, at(post.id, field), out[field], before.map((p) => p?.[field]))
          }
          return out
        })
      )
    : posts
  return { title: sealedTitle, posts: sealedPosts }
}

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')

/** Hex SHA-256 of a plain value, for draft_keep_value (migration 021): an old plain value equal to it is kept. Null when not sealing. */
export const plainHash = (keys, value) => (keys && typeof value === 'string' ? sha256(value) : null)

/** The same for each plain string field of a one-post patch, for draft_keep_patch; null when not sealing. */
export function plainHashes(keys, patch) {
  if (!keys) return null
  const hashes = {}
  for (const field of ['text', 'embeddedTweet']) {
    if (typeof patch[field] === 'string') hashes[field] = sha256(patch[field])
  }
  return hashes
}

/** plainHashes of each post of a full save, in the order sent (MERGED_POSTS keeps it), for draft_keep_posts; null when not sealing. */
export function postHashes(keys, posts) {
  if (!keys || !Array.isArray(posts)) return null
  return posts.map((post) => (post && typeof post === 'object' ? plainHashes(keys, post) : null))
}
