// Reading sealed draft values for a caller (E273 task H13a2, #677; design note #389, sections 2.3 and 4).
// Writes stay plain in this step: no key is made and nothing is sealed here. A value is read as sealed only if it matches the
// sealed pattern AND its owner has a user key with that key_no, until the cutover (`data_key_masters.sealing_on_since` set).
import { query } from './db.js'
import { HttpError } from './http.js'
import { logError } from './log-error.js'
import { DataCryptoError, loadMasters, looksSealed, openUserKeys, readValue } from './data-crypto.js'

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

/** The keys of the caller's user for the key numbers in `numbers`: from the auth statement when it is the active key, else one statement. */
async function keysFor(session, numbers, run) {
  const known = session.dataKeys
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
  if (rows.length === 0) return { keys: new Map(), cutover }
  let masters
  try {
    ;({ masters } = await loadMasters())
  } catch (error) {
    throw new DataCryptoError(503, error.message) // a bad master value: the message names the variable, never the value
  }
  return { keys: await openUserKeys(masters, session.uid, rows), cutover }
}

/** A route answer for a value that does not read: the status of the crypto error, a text with no key and no value. */
function refusal(error, session) {
  if (!(error instanceof DataCryptoError)) return error
  logError(`[data-keys] a value of user ${session.uid} did not read: ${error.message}`, error)
  return new HttpError(error.status, error.status === 503 ? 'Drafts are briefly unavailable' : 'This draft could not be opened')
}

/**
 * Opens every sealed value of `items` = [[value, where], ...] for `session`; resolves to the plain values in the same order.
 * The common case, no value that looks sealed, returns at once with no statement and no master.
 */
export async function readValues(session, items, run = query) {
  const sealed = items.filter(([value]) => looksSealed(value))
  if (sealed.length === 0) return items.map(([value]) => value)
  try {
    const { keys, cutover } = await keysFor(session, [...new Set(sealed.map(([value]) => Number(value.split(':')[1])))], run)
    return await Promise.all(items.map(([value, where]) => readValue(value, where, { keys, cutover })))
  } catch (error) {
    throw refusal(error, session)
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
