// Encrypt existing drafts: one named, reusable, rerunnable job (E273 task H14, #391; plan docs/plans/revisions-and-encryption.md 3.7).
//
// What it does, per table (drafts, draft_revisions, draft_post_versions), for the columns that #389 seals (titles, post texts,
// embedded tweets, the history copies of them):
//   - seals every value that is still plain, with the owner's current user key (the `xenc1:` format of server/data-crypto.js);
//   - re-seals every value sealed under an older key of its owner when a newer key is current;
//   - reports counts per table: plain, current key, older key, unreadable. The goal is plain = 0 and older = 0.
// Locked drafts (client-side sealed) and their history are never touched. Values that cannot be read stay as they are and are counted.
// It never prints draft text, a key or an id of a user: counts only. Errors that come from the database are shown by code only.
//
// Modes (one at a time):
//   --dry-run          (default) counts only; changes nothing; needs no master key.
//   --apply            seals and re-seals, in batches (--batch N, default 100; --max-batches N stops early, to go in small steps).
//                      Each batch is one transaction: it copies the plain originals into `plain_backup`, writes the sealed values with
//                      `set local app.revision_mode = 'rewrite'` (the history trigger writes nothing), then reads every changed row of the
//                      batch back and decrypts it. Any difference rolls the batch back and stops the job (exit 2). Rows that are
//                      already sealed under the current key are skipped, so a rerun is a no-op. Needs DRAFT_MASTER_KEY_<n> and
//                      the database cutover (sealing on): it refuses to run before that.
//   --verify           decrypts every sealed value, and compares each row that has a backup with its backup; prints counts.
//   --restore-plain    rolls back: writes the backup back into the live columns. A row that was edited after the apply (its stored
//                      value no longer matches what the job wrote) is not restored and is counted, so no edit is ever lost.
//                      Needs no key. The backup stays in place (it is marked `restored`); a later --apply may replace it.
//
// NOT in this job: clearing `plain_backup`. That runs only after the owner writes "clear the plain backup" on #391, and not before
// 30 days have passed (Neon keeps its own backups for 30 days: plan section 3.5).
//
// Environment: DATABASE_URL_UNPOOLED (or DATABASE_URL); for --apply the master keys DRAFT_MASTER_KEY_1, 2, ...
// Run it through the GitHub Actions workflow `Encrypt drafts` (docs/operations/encrypt-drafts.md): Preview first, then Production.
//
// Exit codes: 0 done; 1 the job could not run (usage, no key, no cutover, database error); 2 stopped on a mismatch or a blocked row.

import path from 'node:path'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { DataCryptoError, loadMasters, looksSealed, open as openSealed, openUserKey, seal as sealValue } from '../server/data-crypto.js'
import { userKeyRow } from '../server/data-keys.js'

export const TABLES = ['drafts', 'draft_revisions', 'draft_post_versions']
const NIL_UUID = '00000000-0000-0000-0000-000000000000'
const POST_FIELDS = ['text', 'embeddedTweet']

/** A job that cannot run as asked (exit 1). The message never holds a value. */
export class UsageError extends Error {}
/** A batch whose rows did not read back the same (exit 2). The message holds counts, never text. */
export class BatchMismatch extends Error {}

// ---- Database adapters -------------------------------------------------------------------------------------------

/** `{ query(text, params), transaction(fn) }` over one node-postgres client. `fn` gets `q(text, params)`. */
export function clientDb(client) {
  const query = (text, params) => client.query(text, params)
  return {
    query,
    async transaction(fn) {
      await client.query('begin')
      try {
        const result = await fn(query)
        await client.query('commit')
        return result
      } catch (error) {
        await client.query('rollback')
        throw error
      }
    }
  }
}

// ---- Small helpers -----------------------------------------------------------------------------------------------

const zero = () => ({ plain: 0, current: 0, older: 0, unreadable: 0 })
const stats = () => ({ rows: 0, rows_to_change: 0, blocked_rows: 0, ...zero() })
const canon = (value) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : item
  )
const id = (value) => String(value).toLowerCase()
const keyNoOf = (value) => Number(value.split(':')[1])
const isBlank = (value) => /^\s*$/.test(value)
const isLive = (backup) => Boolean(backup) && backup.restored !== true

// ---- Per-user keys -----------------------------------------------------------------------------------------------

/**
 * Key facts of the users in one batch: `Map(uid -> { currentNo, keys: Map(no -> keys), current })`. `currentNo` is the highest key
 * number (0: the user has no key). Keys are opened only when `masters` is given; a key that does not open is left out (its values count as unreadable).
 */
async function loadUsers(q, uids, masters) {
  const users = new Map(uids.map((uid) => [uid, { currentNo: 0, keys: new Map(), current: undefined, rows: [] }]))
  if (uids.length === 0) return users
  const { rows } = await q('select user_id, key_no, master_no, wrapped from user_data_keys where user_id = any($1::uuid[]) order by user_id, key_no', [uids])
  for (const row of rows) {
    const user = users.get(id(row.user_id))
    user.rows.push(row)
    user.currentNo = Math.max(user.currentNo, row.key_no)
  }
  if (masters) for (const [uid, user] of users) await openAll(user, uid, masters)
  return users
}

async function openAll(user, uid, masters) {
  user.keys = new Map()
  for (const row of user.rows) {
    try {
      user.keys.set(row.key_no, await openUserKey(masters, { ...row, userId: uid }))
    } catch (error) {
      if (!(error instanceof DataCryptoError)) throw error
    }
  }
  user.current = user.keys.get(user.currentNo)
}

// ---- Converting values -------------------------------------------------------------------------------------------

/**
 * One converter for a batch. `write` false only classifies (no key is opened, nothing is sealed). `value(v, where, tally, user)`
 * resolves to the value to store: sealed under the current key when it was plain or sealed under an older key.
 */
function converter({ write, deps }) {
  const value = async (stored, where, tally, user) => {
    if (typeof stored !== 'string') return stored
    if (looksSealed(stored)) {
      const no = keyNoOf(stored)
      if (no === user.currentNo) {
        tally.current++
        return stored
      }
      if (no > user.currentNo || user.currentNo === 0) {
        tally.unreadable++
        return stored
      }
      if (!write) {
        tally.older++
        return stored
      }
      const key = user.keys.get(no)
      if (!key || !user.current) {
        tally.unreadable++
        return stored
      }
      let plain
      try {
        plain = await deps.open(key, where, stored)
      } catch {
        tally.unreadable++
        return stored
      }
      tally.older++
      return deps.seal(user.current, where, plain)
    }
    if (where.field === 'embeddedTweet' && isBlank(stored)) return stored // a blank embed is stored as it is (see sealDraft)
    if (write && !user.current) {
      tally.unreadable++ // the user's current key does not open: nothing can be sealed for this user
      return stored
    }
    tally.plain++
    return write ? deps.seal(user.current, where, stored) : stored
  }
  /** A post object: `text` and `embeddedTweet` converted, every other key kept in its place. */
  const post = async (item, draftId, tally, user, uid) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
    const postId = typeof item.id === 'string' ? item.id : ''
    const out = { ...item }
    for (const field of POST_FIELDS) {
      if (typeof item[field] === 'string') out[field] = await value(item[field], { userId: uid, draftId, postId, field }, tally, user)
    }
    return out
  }
  return { value, post }
}

/** The plain form of a stored value: sealed values opened, anything that does not open (or is not sealed) as it is. */
async function plainValue(stored, where, user, deps) {
  if (typeof stored !== 'string' || !looksSealed(stored)) return stored
  const key = user.keys.get(keyNoOf(stored))
  if (!key) return stored
  try {
    return await deps.open(key, where, stored)
  } catch {
    return stored
  }
}

async function plainPost(item, draftId, user, uid, deps) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
  const postId = typeof item.id === 'string' ? item.id : ''
  const out = { ...item }
  for (const field of POST_FIELDS) if (typeof item[field] === 'string') out[field] = await plainValue(item[field], { userId: uid, draftId, postId, field }, user, deps)
  return out
}

const plainPosts = (posts, draftId, user, uid, deps) => (Array.isArray(posts) ? Promise.all(posts.map((item) => plainPost(item, draftId, user, uid, deps))) : posts)

// ---- Reading one batch -------------------------------------------------------------------------------------------

async function readBatch(q, ids, { lock }) {
  const forUpdate = lock ? 'for update' : ''
  const { rows: drafts } = await q(
    `select id, user_id, title, posts, plain_backup from drafts where id = any($1::uuid[]) and not locked order by id ${forUpdate}`,
    [ids]
  )
  const found = drafts.map((row) => row.id)
  const { rows: revisions } = await q('select draft_id, seq, title, plain_backup from draft_revisions where draft_id = any($1::uuid[]) and title is not null', [found])
  const { rows: versions } = await q(
    'select draft_id, post_id, seq, body, plain_backup from draft_post_versions where draft_id = any($1::uuid[]) and body is not null',
    [found]
  )
  return { drafts, revisions, versions }
}

/** The classification (and, with `write`, the new values) of every row of a batch. No statement runs here. */
async function planBatch(batch, users, { write, deps }) {
  const conv = converter({ write, deps })
  const owner = new Map(batch.drafts.map((row) => [id(row.id), id(row.user_id)]))
  const plan = { drafts: [], draft_revisions: [], draft_post_versions: [], tally: { drafts: stats(), draft_revisions: stats(), draft_post_versions: stats() }, plainByUser: new Map() }
  const note = (uid, tally) => plan.plainByUser.set(uid, (plan.plainByUser.get(uid) ?? 0) + tally.plain)

  for (const row of batch.drafts) {
    const [draftId, uid] = [id(row.id), id(row.user_id)]
    const user = users.get(uid)
    const tally = zero()
    const title = await conv.value(row.title, { userId: uid, draftId, postId: '', field: 'title' }, tally, user)
    const posts = Array.isArray(row.posts) ? await Promise.all(row.posts.map((item) => conv.post(item, draftId, tally, user, uid))) : row.posts
    plan.drafts.push({ row, draftId, uid, tally, next: { title, posts }, changed: write ? canon([title, posts]) !== canon([row.title, row.posts]) : tally.plain + tally.older > 0 })
    note(uid, tally)
  }
  for (const row of batch.revisions) {
    const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
    const tally = zero()
    const title = await conv.value(row.title, { userId: uid, draftId, postId: '', field: 'title' }, tally, users.get(uid))
    plan.draft_revisions.push({ row, draftId, uid, tally, next: { title }, changed: write ? title !== row.title : tally.plain + tally.older > 0 })
    note(uid, tally)
  }
  for (const row of batch.versions) {
    const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
    const tally = zero()
    const body = await conv.post(row.body, draftId, tally, users.get(uid), uid)
    plan.draft_post_versions.push({ row, draftId, uid, tally, next: { body }, changed: write ? canon(body) !== canon(row.body) : tally.plain + tally.older > 0 })
    note(uid, tally)
  }
  for (const table of TABLES) {
    for (const item of plan[table]) {
      const total = plan.tally[table]
      total.rows++
      for (const kind of Object.keys(zero())) total[kind] += item.tally[kind]
      if (item.changed) total.rows_to_change++
    }
  }
  return plan
}

const add = (total, part) => {
  for (const key of Object.keys(part)) total[key] = (total[key] ?? 0) + part[key]
}

// ---- Modes -------------------------------------------------------------------------------------------------------

async function eachBatch(db, { batch, maxBatches }, fn) {
  let last = NIL_UUID
  for (let n = 1; n <= maxBatches; n++) {
    const { rows } = await db.query('select id from drafts where not locked and id > $1::uuid order by id limit $2', [last, batch])
    if (rows.length === 0) return
    last = rows.at(-1).id
    if ((await fn(rows.map((row) => row.id), n)) === false) return
  }
}

async function dryRun(db, options, report) {
  await eachBatch(db, options, async (ids) => {
    const batch = await readBatch(db.query, ids, { lock: false })
    const plan = await planBatch(batch, await loadUsers(db.query, [...new Set(batch.drafts.map((row) => id(row.user_id)))], null), { write: false, deps: options.deps })
    for (const table of TABLES) add(report.tables[table], plan.tally[table])
    report.batches++
  })
}

/** The masters and the cutover state, checked before any write. Never calls the sealing gate (it could switch sealing on). */
async function prepareApply(db, env) {
  let loaded
  try {
    loaded = await loadMasters(env)
  } catch (error) {
    throw new UsageError(error.message) // names the variable, never its value
  }
  if (loaded.active === null) throw new UsageError('DRAFT_MASTER_KEY_1 is not set: --apply needs the master keys')
  const { rows } = await db.query('select master_no, fingerprint, sealing_on_since from data_key_masters order by master_no')
  if (!rows.some((row) => row.sealing_on_since !== null)) throw new UsageError('Sealing is not on in this database yet (no cutover): new writes are still plain, so encrypting old rows now would be undone')
  for (const row of rows) {
    const master = loaded.masters.get(row.master_no)
    if (master && master.fingerprint !== row.fingerprint) throw new UsageError(`DRAFT_MASTER_KEY_${row.master_no} does not match the key this database was set up with`)
  }
  return { masters: loaded.masters, active: loaded.active }
}

/** The new backup of a row: its plain originals when it had plain values; else the old backup follows the row only if the row was still as the job wrote it (an edit keeps it out of restore). */
const backupSql = (md5Sql, oldMd5Sql, fresh) =>
  `plain_backup = case when ${fresh} is not null then ${fresh} || jsonb_build_object('sealed_md5', ${md5Sql})
                       when plain_backup is not null and plain_backup->>'restored' is distinct from 'true'
                            and ${oldMd5Sql} = plain_backup->>'sealed_md5'
                         then plain_backup || jsonb_build_object('sealed_md5', ${md5Sql})
                       else plain_backup end`

/** A row to write, or null: unchanged, or blocked (a live backup and plain values again: nothing is overwritten). */
function writable(item, result, table) {
  if (!item.changed) return null
  const fresh = item.tally.plain > 0
  if (fresh && isLive(item.row.plain_backup)) {
    result[table].blocked_rows++
    return null
  }
  return { item, fresh }
}

/** The updates of one batch; resolves to the rows written, per table. */
async function writeRows(q, plan, result) {
  const written = { drafts: [], draft_revisions: [], draft_post_versions: [] }
  for (const item of plan.drafts) {
    const job = writable(item, result, 'drafts')
    if (!job) continue
    await q(
      `update drafts set title = $2::text, posts = $3::jsonb, ${backupSql("md5($2::text || ($3::jsonb)::text)", 'md5(title || posts::text)', '$4::jsonb')} where id = $1`,
      [item.row.id, item.next.title, JSON.stringify(item.next.posts), job.fresh ? JSON.stringify({ title: item.row.title, posts: item.row.posts }) : null]
    )
    written.drafts.push(item)
  }
  for (const item of plan.draft_revisions) {
    const job = writable(item, result, 'draft_revisions')
    if (!job) continue
    await q(
      `update draft_revisions set title = $3::text, ${backupSql('md5($3::text)', 'md5(title)', '$4::jsonb')} where draft_id = $1 and seq = $2`,
      [item.row.draft_id, item.row.seq, item.next.title, job.fresh ? JSON.stringify({ title: item.row.title }) : null]
    )
    written.draft_revisions.push(item)
  }
  for (const item of plan.draft_post_versions) {
    const job = writable(item, result, 'draft_post_versions')
    if (!job) continue
    await q(
      `update draft_post_versions set body = $4::jsonb, ${backupSql('md5(($4::jsonb)::text)', 'md5(body::text)', '$5::jsonb')} where draft_id = $1 and post_id = $2 and seq = $3`,
      [item.row.draft_id, item.row.post_id, item.row.seq, JSON.stringify(item.next.body), job.fresh ? JSON.stringify({ body: item.row.body }) : null]
    )
    written.draft_post_versions.push(item)
  }
  return written
}

/** Reads every written row back and decrypts it: its plain text must equal the plain text the row had before. Resolves to the number of rows that differ. */
async function readBack(q, ids, written, users, deps) {
  const again = await readBatch(q, ids, { lock: false })
  const draftsNow = new Map(again.drafts.map((row) => [id(row.id), row]))
  const revisionsNow = new Map(again.revisions.map((row) => [`${id(row.draft_id)}|${row.seq}`, row]))
  const versionsNow = new Map(again.versions.map((row) => [`${id(row.draft_id)}|${row.post_id}|${row.seq}`, row]))
  let bad = 0
  for (const item of written.drafts) {
    const user = users.get(item.uid)
    const now = draftsNow.get(item.draftId)
    const where = { userId: item.uid, draftId: item.draftId, postId: '', field: 'title' }
    const form = async (row) => canon([await plainValue(row.title, where, user, deps), await plainPosts(row.posts, item.draftId, user, item.uid, deps)])
    if (!now || (await form(item.row)) !== (await form(now)) || !sealedEverywhere(now, item)) bad++
  }
  for (const item of written.draft_revisions) {
    const user = users.get(item.uid)
    const now = revisionsNow.get(`${item.draftId}|${item.row.seq}`)
    const where = { userId: item.uid, draftId: item.draftId, postId: '', field: 'title' }
    if (!now || (await plainValue(item.row.title, where, user, deps)) !== (await plainValue(now.title, where, user, deps))) bad++
  }
  for (const item of written.draft_post_versions) {
    const user = users.get(item.uid)
    const now = versionsNow.get(`${item.draftId}|${item.row.post_id}|${item.row.seq}`)
    const form = async (row) => canon(await plainPost(row.body, item.draftId, user, item.uid, deps))
    if (!now || (await form(item.row)) !== (await form(now))) bad++
  }
  return bad
}

/** A user with plain values and no key yet gets key 1 under the active master, as the first sealed write would. */
async function ensureKeys(q, plan, users, state) {
  for (const [uid, plain] of plan.plainByUser) {
    const user = users.get(uid)
    if (plain > 0 && user.currentNo === 0) {
      user.rows.push(await userKeyRow(uid, state, q))
      user.currentNo = user.rows.at(-1).key_no
      await openAll(user, uid, state.masters)
    }
  }
}

function applyBatch(db, ids, state, deps) {
  return db.transaction(async (q) => {
    await q("set local lock_timeout = '5s'")
    await q("set local app.revision_mode = 'rewrite'") // the history trigger writes nothing while rows are rewritten
    const batch = await readBatch(q, ids, { lock: true })
    const users = await loadUsers(q, [...new Set(batch.drafts.map((row) => id(row.user_id)))], state.masters)
    await ensureKeys(q, await planBatch(batch, users, { write: false, deps }), users, state)
    const plan = await planBatch(batch, users, { write: true, deps })
    const result = { drafts: stats(), draft_revisions: stats(), draft_post_versions: stats() }
    for (const table of TABLES) add(result[table], plan.tally[table])
    const written = await writeRows(q, plan, result)
    const bad = await readBack(q, ids, written, users, deps)
    if (bad > 0) throw new BatchMismatch(`${bad} of ${TABLES.reduce((n, table) => n + written[table].length, 0)} rows of this batch did not read back the same; the batch was rolled back`)
    return result
  })
}

/** After a write, every string that was plain must now be sealed (a blank embed stays as it is). A row with unreadable values is not checked this way. */
function sealedEverywhere(now, item) {
  if (!now) return false
  if (item.tally.unreadable > 0) return true
  const fine = (value, field) => typeof value !== 'string' || looksSealed(value) || (field === 'embeddedTweet' && isBlank(value))
  const posts = Array.isArray(now.posts) ? now.posts : []
  return fine(now.title, 'title') && posts.every((post) => !post || typeof post !== 'object' || POST_FIELDS.every((field) => fine(post[field], field)))
}

async function apply(db, options, report) {
  const state = await prepareApply(db, options.env)
  await eachBatch(db, options, async (ids) => {
    try {
      const result = await applyBatch(db, ids, state, options.deps)
      for (const table of TABLES) add(report.tables[table], result[table])
      report.batches++
      if (TABLES.some((table) => result[table].blocked_rows > 0)) report.stopped = 'blocked rows: a row has a live backup and plain values again'
    } catch (error) {
      if (!(error instanceof BatchMismatch)) throw error
      report.stopped = error.message
      report.rolled_back_batches++
      return false
    }
    return !report.stopped
  })
}

// ---- Verify ------------------------------------------------------------------------------------------------------

async function verify(db, options, report) {
  const { masters } = await prepareVerify(db, options.env)
  for (const table of TABLES) Object.assign(report.tables[table], { opened_ok: 0, failed_to_open: 0, with_backup: 0, backup_equal: 0, backup_differs: 0, changed_since_apply: 0 })
  const { deps } = options
  await eachBatch(db, options, async (ids) => {
    const batch = await readBatch(db.query, ids, { lock: false })
    const owner = new Map(batch.drafts.map((row) => [id(row.id), id(row.user_id)]))
    const users = await loadUsers(db.query, [...new Set(owner.values())], masters)
    const plan = await planBatch(batch, users, { write: false, deps })
    for (const table of TABLES) add(report.tables[table], plan.tally[table])
    report.batches++

    // Every sealed value must open; the three tables are counted separately.
    const check = async (table, stored, where, user) => {
      if (typeof stored !== 'string' || !looksSealed(stored)) return
      const key = user.keys.get(keyNoOf(stored))
      try {
        if (!key) throw new Error('no key')
        await deps.open(key, where, stored)
        report.tables[table].opened_ok++
      } catch {
        report.tables[table].failed_to_open++
      }
    }
    const checkPost = async (table, post, draftId, uid, user) => {
      if (!post || typeof post !== 'object') return
      const postId = typeof post.id === 'string' ? post.id : ''
      for (const field of POST_FIELDS) await check(table, post[field], { userId: uid, draftId, postId, field }, user)
    }
    for (const row of batch.drafts) {
      const [draftId, uid] = [id(row.id), id(row.user_id)]
      await check('drafts', row.title, { userId: uid, draftId, postId: '', field: 'title' }, users.get(uid))
      for (const post of Array.isArray(row.posts) ? row.posts : []) await checkPost('drafts', post, draftId, uid, users.get(uid))
    }
    for (const row of batch.revisions) {
      const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
      await check('draft_revisions', row.title, { userId: uid, draftId, postId: '', field: 'title' }, users.get(uid))
    }
    for (const row of batch.versions) await checkPost('draft_post_versions', row.body, id(row.draft_id), owner.get(id(row.draft_id)), users.get(owner.get(id(row.draft_id))))

    // Every row with a backup: the decrypted live value must equal the backup (both read in plain form).
    const compare = async (table, row, liveMd5Sql, liveForm, backupForm) => {
      if (!row.plain_backup || row.plain_backup.restored === true) return
      const counts = report.tables[table]
      counts.with_backup++
      const { rows } = await db.query(liveMd5Sql.text, liveMd5Sql.params)
      if (rows[0]?.md5 !== row.plain_backup.sealed_md5) {
        counts.changed_since_apply++
        return
      }
      const equal = canon(await liveForm()) === canon(await backupForm())
      counts[equal ? 'backup_equal' : 'backup_differs']++
    }
    for (const row of batch.drafts) {
      const [draftId, uid] = [id(row.id), id(row.user_id)]
      const user = users.get(uid)
      const form = async (title, posts) => [await plainValue(title, { userId: uid, draftId, postId: '', field: 'title' }, user, deps), await plainPosts(posts, draftId, user, uid, deps)]
      await compare('drafts', row, { text: 'select md5(title || posts::text) as md5 from drafts where id = $1', params: [row.id] },
        () => form(row.title, row.posts), () => form(row.plain_backup.title, row.plain_backup.posts))
    }
    for (const row of batch.revisions) {
      const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
      const where = { userId: uid, draftId, postId: '', field: 'title' }
      await compare('draft_revisions', row, { text: 'select md5(title) as md5 from draft_revisions where draft_id = $1 and seq = $2', params: [row.draft_id, row.seq] },
        () => plainValue(row.title, where, users.get(uid), deps), () => plainValue(row.plain_backup.title, where, users.get(uid), deps))
    }
    for (const row of batch.versions) {
      const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
      await compare('draft_post_versions', row, { text: 'select md5(body::text) as md5 from draft_post_versions where draft_id = $1 and post_id = $2 and seq = $3', params: [row.draft_id, row.post_id, row.seq] },
        () => plainPost(row.body, draftId, users.get(uid), uid, deps), () => plainPost(row.plain_backup.body, draftId, users.get(uid), uid, deps))
    }
  })
}

/** Verify opens keys, so it needs the master variables, but not the cutover. */
async function prepareVerify(db, env) {
  try {
    const loaded = await loadMasters(env)
    if (loaded.active === null) throw new UsageError('DRAFT_MASTER_KEY_1 is not set: --verify needs the master keys to open the values')
    return loaded
  } catch (error) {
    if (error instanceof UsageError) throw error
    throw new UsageError(error.message)
  }
}

// ---- Restore -----------------------------------------------------------------------------------------------------

async function restore(db, options, report) {
  for (const table of TABLES) Object.assign(report.tables[table], { with_backup: 0, restored: 0, changed_since_apply: 0 })
  await eachBatch(db, options, async (ids) => {
    await db.transaction(async (q) => {
      await q("set local lock_timeout = '5s'")
      await q("set local app.revision_mode = 'rewrite'")
      const unlocked = (await q('select id from drafts where id = any($1::uuid[]) and not locked order by id for update', [ids])).rows.map((row) => row.id)
      const flag = "plain_backup is not null and plain_backup->>'restored' is distinct from 'true'"
      const count = async (table, where) => Number((await q(`select count(*) as n from ${table} where ${where} and ${flag}`, [unlocked])).rows[0].n)
      report.tables.drafts.with_backup += await count('drafts', 'id = any($1::uuid[])')
      report.tables.draft_revisions.with_backup += await count('draft_revisions', 'draft_id = any($1::uuid[])')
      report.tables.draft_post_versions.with_backup += await count('draft_post_versions', 'draft_id = any($1::uuid[])')
      const done = async (_table, sql) => (await q(sql, [unlocked])).rows.length
      report.tables.drafts.restored += await done('drafts',
        `update drafts set title = plain_backup->>'title', posts = plain_backup->'posts', plain_backup = plain_backup || '{"restored": true}'::jsonb
          where id = any($1::uuid[]) and ${flag} and md5(title || posts::text) = plain_backup->>'sealed_md5' returning id`)
      report.tables.draft_revisions.restored += await done('draft_revisions',
        `update draft_revisions set title = plain_backup->>'title', plain_backup = plain_backup || '{"restored": true}'::jsonb
          where draft_id = any($1::uuid[]) and ${flag} and md5(title) = plain_backup->>'sealed_md5' returning draft_id`)
      report.tables.draft_post_versions.restored += await done('draft_post_versions',
        `update draft_post_versions set body = plain_backup->'body', plain_backup = plain_backup || '{"restored": true}'::jsonb
          where draft_id = any($1::uuid[]) and ${flag} and md5(body::text) = plain_backup->>'sealed_md5' returning draft_id`)
    })
    report.batches++
  })
  for (const table of TABLES) report.tables[table].changed_since_apply = report.tables[table].with_backup - report.tables[table].restored
}

// ---- Other columns -----------------------------------------------------------------------------------------------

const SEALED_COLUMNS = new Set(['drafts.title', 'drafts.posts', 'draft_revisions.title', 'draft_post_versions.body'])
// Columns that hold text a person typed (not draft text) and are stored plain. A follow-up task decides what to seal.
const USER_TEXT_COLUMNS = new Set(['drafts.last_label', 'draft_revisions.label', 'api_tokens.name', 'oauth_clients.client_name', 'users.name'])
// Text or jsonb columns that hold no user text: identifiers, hashes, key material, counters, labels the app writes itself.
const NOT_USER_TEXT = new Set([
  'admin_audit.action', 'admin_audit.actor_login', 'admin_audit.details', 'admin_audit.outcome', 'admin_audit.target_login', 'api_tokens.created_via',
  'api_tokens.token_hash', 'api_tokens.token_prefix', 'data_key_masters.fingerprint', 'draft_post_versions.post_id', 'draft_revisions.actor_kind',
  'draft_revisions.actor_name', 'draft_revisions.post_order', 'drafts.last_actor_kind', 'drafts.last_actor_name', 'image_files.url', 'image_upload_links.post_id',
  'image_upload_links.token_hash', 'metrics_alert_state.kind', 'metrics_daily.buckets', 'metrics_daily.caller', 'metrics_daily.op', 'metrics_daily.route',
  'metrics_hourly.buckets', 'metrics_hourly.caller', 'metrics_hourly.op', 'metrics_hourly.route', 'oauth_clients.client_id', 'oauth_clients.kind',
  'oauth_clients.redirect_uris', 'oauth_codes.code_challenge', 'oauth_codes.code_hash', 'oauth_codes.redirect_uri', 'oauth_grants.admin_pending_hash',
  'oauth_grants.client_id', 'oauth_grants.resource', 'oauth_grants.scope', 'oauth_tokens.kind', 'oauth_tokens.token_hash', 'ops_daily.kind', 'ops_daily.name',
  'ops_daily.source', 'ops_daily.status', 'ops_events.attrs', 'ops_events.id', 'ops_events.kind', 'ops_events.link', 'ops_events.name', 'ops_events.source',
  'ops_events.status', 'revoked_sessions.jti', 'schema_migrations.name', 'share_link_views.country', 'share_link_views.dedupe_key', 'share_link_views.format',
  'share_link_views.ip_prefix', 'share_link_views.link_ref', 'share_link_views.ua_summary', 'share_tokens.snapshot', 'user_data_keys.wrapped', 'user_keys.proof_hash',
  'user_keys.public_key', 'user_keys.salt', 'user_keys.wrapped_private', 'user_keys.wrapped_private_recovery', 'users.avatar_url', 'users.login', 'users.suspended_reason',
  'users.ui_flags'
])

/**
 * Text, jsonb and array columns outside the sealed set. `user_text_unsealed` holds user-written text (with the number of non-empty
 * values, never a value); `unclassified` are columns this job does not know yet: a new one means a follow-up task must decide.
 */
export async function otherColumns(query) {
  const { rows } = await query(
    `select c.table_name, c.column_name from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and c.data_type in ('text', 'character varying', 'jsonb', 'json', 'ARRAY') order by 1, 2`
  )
  const out = { user_text_unsealed: [], unclassified: [] }
  for (const { table_name: table, column_name: column } of rows) {
    const name = `${table}.${column}`
    if (SEALED_COLUMNS.has(name) || column === 'plain_backup' || NOT_USER_TEXT.has(name)) continue
    if (USER_TEXT_COLUMNS.has(name)) {
      const { rows: counted } = await query(`select count(*) filter (where "${column}" is not null and "${column}"::text <> '') as n from "${table}"`)
      out.user_text_unsealed.push({ column: name, non_empty_values: Number(counted[0].n) })
    } else out.unclassified.push(name)
  }
  return out
}

// ---- Entry points ------------------------------------------------------------------------------------------------

/**
 * Runs one mode and resolves to the report (counts only). `deps.seal` and `deps.open` exist for tests (a forced mismatch).
 * `report.stopped` is set when a batch was rolled back or a row was blocked (exit 2).
 */
export async function runJob(db, { mode = 'dry-run', batch = 100, maxBatches = Infinity, env = process.env, deps = {} } = {}) {
  if (!['dry-run', 'apply', 'verify', 'restore-plain'].includes(mode)) throw new UsageError(`Unknown mode: ${mode}`)
  if (!Number.isInteger(batch) || batch < 1 || batch > 1000) throw new UsageError('--batch must be a whole number from 1 to 1000')
  const options = { batch, maxBatches, env, deps: { seal: sealValue, open: openSealed, ...deps } }
  const report = {
    mode, batch_size: batch, batches: 0, rolled_back_batches: 0, stopped: null,
    locked_drafts_skipped: Number((await db.query('select count(*) as n from drafts where locked')).rows[0].n),
    tables: { drafts: stats(), draft_revisions: stats(), draft_post_versions: stats() }
  }
  if (mode === 'dry-run') await dryRun(db, options, report)
  if (mode === 'apply') await apply(db, options, report)
  if (mode === 'verify') await verify(db, options, report)
  if (mode === 'restore-plain') await restore(db, options, report)
  report.other_columns = await otherColumns(db.query)
  return report
}

export function parseArgs(argv) {
  const modes = ['--dry-run', '--apply', '--verify', '--restore-plain'].filter((flag) => argv.includes(flag))
  if (modes.length > 1) throw new UsageError(`Use one mode only (got ${modes.join(', ')})`)
  const number = (flag) => {
    const at = argv.indexOf(flag)
    if (at === -1) return undefined
    const value = Number(argv[at + 1])
    if (!Number.isInteger(value) || value < 1) throw new UsageError(`${flag} needs a whole number`)
    return value
  }
  const known = new Set(['--dry-run', '--apply', '--verify', '--restore-plain', '--batch', '--max-batches'])
  for (const [i, arg] of argv.entries()) {
    if (arg.startsWith('--') && !known.has(arg)) throw new UsageError(`Unknown option ${arg}`)
    if (!arg.startsWith('--') && !['--batch', '--max-batches'].includes(argv[i - 1])) throw new UsageError(`Unexpected argument ${arg}`)
  }
  return { mode: (modes[0] ?? '--dry-run').slice(2), batch: number('--batch'), maxBatches: number('--max-batches') }
}

/** The report as lines of counts for a log and the job summary. */
export function formatReport(report) {
  const lines = [`mode: ${report.mode}`, `batches: ${report.batches} (size ${report.batch_size}), rolled back: ${report.rolled_back_batches}`, `locked drafts skipped: ${report.locked_drafts_skipped}`]
  for (const [table, counts] of Object.entries(report.tables)) lines.push(`${table}: ${Object.entries(counts).map(([key, value]) => `${key}=${value}`).join(' ')}`)
  for (const item of report.other_columns?.user_text_unsealed ?? []) lines.push(`user text still plain: ${item.column} (${item.non_empty_values} non-empty values)`)
  for (const name of report.other_columns?.unclassified ?? []) lines.push(`unclassified text column: ${name}`)
  if (report.stopped) lines.push(`STOPPED: ${report.stopped}`)
  return lines
}

async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL
  if (!url) throw new UsageError('DATABASE_URL_UNPOOLED (or DATABASE_URL) is not set')
  const args = parseArgs(process.argv.slice(2))
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    const report = await runJob(clientDb(client), { mode: args.mode, batch: args.batch, maxBatches: args.maxBatches })
    const lines = formatReport(report)
    console.log(lines.join('\n'))
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Encrypt drafts\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`)
    process.exitCode = report.stopped ? 2 : 0
  } finally {
    await client.end()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    // Database errors can quote a row: show their code only. Our own errors and the crypto errors never hold a value.
    const ours = error instanceof UsageError || error instanceof BatchMismatch || error instanceof DataCryptoError
    console.error(ours ? `[encrypt-drafts] ${error.message}` : `[encrypt-drafts] unexpected ${error?.name ?? 'error'}${error?.code ? ` (code ${error.code})` : ''}; details are hidden because they could hold draft text`)
    process.exit(error instanceof BatchMismatch ? 2 : 1)
  })
}
