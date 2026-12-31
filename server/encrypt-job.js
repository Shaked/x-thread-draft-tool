// Encrypt existing drafts: one named, reusable, rerunnable job (E273 task H14, #391; plan docs/plans/revisions-and-encryption.md 3.7).
// The shared job logic (#771): scripts/encrypt-drafts.mjs (CLI) and the admin route server/admin/encrypt-drafts.js both call it.
//
// What it does, per table (drafts, draft_revisions, draft_post_versions), for the columns that #389 seals (titles, post texts,
// embedded tweets, the history copies of them):
//   - seals every value that is still plain, with the owner's current user key (the `xenc1:` format of server/data-crypto.js);
//   - re-seals every value sealed under an older key of its owner when a newer key is current;
//   - reports counts per table: plain, current key, older key, unreadable. The goal is plain = 0 and older = 0.
// Locked drafts (sealed in the browser) and their history are never rewritten: no title, post or body of one changes. The only thing the job
// does to them is delete their `plain_backup` copies when the owner's flag is `yes` (see below). Values that cannot be read stay as they are and are counted.
// It never prints draft text, a key or an id of a user: counts only. Errors that come from the database are shown by code only.
//
// Modes (`mode` of runJob and runStep; the CLI takes them as flags --dry-run, --apply, --verify, --restore-plain):
//   dry-run        (default) counts only; changes nothing; needs no master key.
//   apply          seals and re-seals, in batches (`batch`, default 100; `maxBatches` stops early).
//                  Each batch is one transaction: it copies the plain originals into `plain_backup`, writes the sealed values with
//                  `set local app.revision_mode = 'rewrite'` (the history trigger writes nothing), then reads every changed row of the
//                  batch back and decrypts it. Any difference rolls the batch back and stops the job (`report.stopped`). Rows that are
//                  already sealed under the current key are skipped, so a rerun is a no-op. Needs DRAFT_MASTER_KEY_<n> and
//                  the database cutover (sealing on); it refuses to run before that, or when a master set here is not stored in
//                  the database (or differs), or when the newest master set is not the newest the database stores.
//   verify         decrypts every sealed value, and compares each row that has a backup with its backup; counts only.
//   restore-plain  rolls back: writes the backup back into the live columns. A row that was edited after the apply (its stored
//                  value no longer matches what the job wrote) is not restored and is counted, so no edit is ever lost.
//                  Needs no key. The backup stays in place (it is marked `restored`); a later apply may replace it.
//
// The plain copy and the account flag `encryption` (server/admin/flags.js, read per draft owner; default shadow):
//   shadow  seal and keep the plain copy; every apply and verify checks that the sealed value opens to it.
//   no      skip the account: its rows stay as they are (counted as skipped_rows).
//   yes     seal, read every row back, and keep no plain copy: an older backup is deleted. Locking a draft deletes it too.
// A backup is deleted only for a `yes` account (here and in server/routes/lock.js). The job never deletes one otherwise.
//
// Callers: server/admin/encrypt-drafts.js runs one bounded step per call (runStep) in the app, with the master keys of the
// deployment (master keys live only in Vercel); scripts/encrypt-drafts.mjs is the command line (runJob, its own exit codes).
// `db` is `{ query, transaction }`; `env` holds DRAFT_MASTER_KEY_1, 2, ... (default process.env). Runbook: docs/operations/encrypt-drafts.md.

import { DataCryptoError, loadMasters, looksSealed, open as openSealed, openUserKey, seal as sealValue } from './data-crypto.js'
import { userKeyRow } from './data-keys.js'
import { encryptionModeSql, flagJoin } from './admin/flag-sql.js'

export { DataCryptoError }

export const TABLES = ['drafts', 'draft_revisions', 'draft_post_versions']
export const JOB_MODES = ['dry-run', 'apply', 'verify', 'restore-plain']
const NIL_UUID = '00000000-0000-0000-0000-000000000000'
const POST_FIELDS = ['text', 'embeddedTweet']
const ENCRYPTION_MODES = ['no', 'shadow', 'yes']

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
const stats = () => ({ rows: 0, rows_to_change: 0, blocked_rows: 0, skipped_rows: 0, ...zero(), with_backup: 0, backup_equal: 0, backup_differs: 0, changed_since_apply: 0, backups_cleared: 0 })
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
  const users = new Map(uids.map((uid) => [uid, { currentNo: 0, keys: new Map(), current: undefined, rows: [], mode: 'shadow' }]))
  if (uids.length === 0) return users
  // The account's `encryption` mode (server/admin/flag-sql.js, #956): the flag's audience and value, or the value the admin set for the account.
  const { rows: flags } = await q(`select u.id, ${encryptionModeSql()} as mode from users u ${flagJoin('encryption')} where u.id = any($1::uuid[])`, [uids])
  for (const row of flags) if (ENCRYPTION_MODES.includes(row.mode)) users.get(id(row.id)).mode = row.mode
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
  user.opened = true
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
      // Keys were opened for this user (apply, verify) and this one is not among them: its master is not here or it does not open.
      if (user.opened && !user.keys.has(no) && no <= user.currentNo) {
        tally.unreadable++
        return stored
      }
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
    `select id, user_id, title, posts, plain_backup, md5(title || posts::text) as row_md5 from drafts where id = any($1::uuid[]) and not locked order by id ${forUpdate}`,
    [ids]
  )
  const found = drafts.map((row) => row.id)
  const { rows: revisions } = await q('select draft_id, seq, title, plain_backup, md5(title) as row_md5 from draft_revisions where draft_id = any($1::uuid[]) and title is not null', [found])
  const { rows: versions } = await q(
    'select draft_id, post_id, seq, body, plain_backup, md5(body::text) as row_md5 from draft_post_versions where draft_id = any($1::uuid[]) and body is not null',
    [found]
  )
  return { drafts, revisions, versions }
}

/**
 * The classification (and, with `write`, the new values) of every row of a batch. No statement runs here. A row of an account whose
 * `encryption` flag is `no` is skipped: it is counted in `skipped_rows` and nothing else.
 */
async function planBatch(batch, users, { write, deps }) {
  const conv = converter({ write, deps })
  const owner = new Map(batch.drafts.map((row) => [id(row.id), id(row.user_id)]))
  const plan = { drafts: [], draft_revisions: [], draft_post_versions: [], tally: { drafts: stats(), draft_revisions: stats(), draft_post_versions: stats() }, plainByUser: new Map() }
  const needsWork = (tally) => tally.plain + tally.older > 0
  const entry = async (table, row, draftId, uid, convert) => {
    const user = users.get(uid)
    const tally = zero()
    if (user.mode === 'no') {
      plan[table].push({ row, draftId, uid, mode: user.mode, tally, changed: false, skipped: true })
      return
    }
    const { next, changed } = await convert(user, tally)
    plan[table].push({ row, draftId, uid, mode: user.mode, tally, next, changed })
    plan.plainByUser.set(uid, (plan.plainByUser.get(uid) ?? 0) + tally.plain)
  }

  for (const row of batch.drafts) {
    const [draftId, uid] = [id(row.id), id(row.user_id)]
    await entry('drafts', row, draftId, uid, async (user, tally) => {
      const title = await conv.value(row.title, { userId: uid, draftId, postId: '', field: 'title' }, tally, user)
      const posts = Array.isArray(row.posts) ? await Promise.all(row.posts.map((item) => conv.post(item, draftId, tally, user, uid))) : row.posts
      return { next: { title, posts }, changed: write ? canon([title, posts]) !== canon([row.title, row.posts]) : needsWork(tally) }
    })
  }
  for (const row of batch.revisions) {
    const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
    await entry('draft_revisions', row, draftId, uid, async (user, tally) => {
      const title = await conv.value(row.title, { userId: uid, draftId, postId: '', field: 'title' }, tally, user)
      return { next: { title }, changed: write ? title !== row.title : needsWork(tally) }
    })
  }
  for (const row of batch.versions) {
    const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
    await entry('draft_post_versions', row, draftId, uid, async (user, tally) => {
      const body = await conv.post(row.body, draftId, tally, user, uid)
      return { next: { body }, changed: write ? canon(body) !== canon(row.body) : needsWork(tally) }
    })
  }
  for (const table of TABLES) {
    for (const item of plan[table]) {
      const total = plan.tally[table]
      total.rows++
      if (item.skipped) total.skipped_rows++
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

/** Unlocked drafts in id order, `batch` at a time. `offset` skips that many drafts before the first batch (one in-app step, #771). */
async function eachBatch(db, { batch, maxBatches, offset = 0 }, fn) {
  let last = NIL_UUID
  for (let n = 1; n <= maxBatches; n++) {
    const { rows } = await db.query('select id from drafts where not locked and id > $1::uuid order by id offset $3 limit $2', [last, batch, n === 1 ? offset : 0])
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
  // Every master in the environment must be one this database stores, with the same fingerprint, and the environment's newest
  // master must be the newest the database stores: a job with a stale or foreign key set would seal under the wrong master.
  const stored = new Map(rows.map((row) => [row.master_no, row.fingerprint]))
  for (const master of loaded.masters.values()) {
    if (!stored.has(master.no)) throw new UsageError(`DRAFT_MASTER_KEY_${master.no} is not stored in this database: it is not a key this database was set up with`)
    if (stored.get(master.no) !== master.fingerprint) throw new UsageError(`DRAFT_MASTER_KEY_${master.no} does not match the key this database was set up with`)
  }
  const newest = Math.max(...stored.keys())
  if (loaded.active !== newest) throw new UsageError(`DRAFT_MASTER_KEY_${newest} is the newest master this database stores, but it is not the newest one set here`)
  return { masters: loaded.masters, active: loaded.active }
}

/** The new backup of a row: its plain originals when it had plain values; else the old backup follows the row only if the row was still as the job wrote it (an edit keeps it out of restore). */
const backupSql = (md5Sql, oldMd5Sql, fresh) =>
  `plain_backup = case when ${fresh} is not null then ${fresh} || jsonb_build_object('sealed_md5', ${md5Sql})
                       when t.plain_backup is not null and t.plain_backup->>'restored' is distinct from 'true'
                            and ${oldMd5Sql} = t.plain_backup->>'sealed_md5'
                         then t.plain_backup || jsonb_build_object('sealed_md5', ${md5Sql})
                       else t.plain_backup end`

/** A row to write, or null: unchanged, or blocked (a live backup and plain values again: nothing is overwritten). */
function writable(item, result, table) {
  if (!item.changed) return null
  // An account set to `yes` keeps no plain copy: its originals live only in this transaction, which rolls back if a row does not read back.
  const fresh = item.tally.plain > 0 && item.mode !== 'yes'
  if (fresh && isLive(item.row.plain_backup)) {
    result[table].blocked_rows++
    return null
  }
  return { item, fresh }
}

// One update per table and batch (#893): the rows come as one JSON list of text fields, each read as the per-row statement read
// its parameters (`x.posts::jsonb` is `$3::jsonb` was). Every row is named once, so each row gets the same values as before.
const WRITE_SQL = {
  drafts: `update drafts t set title = x.title, posts = x.posts::jsonb,
             ${backupSql('md5(x.title || (x.posts::jsonb)::text)', 'md5(t.title || t.posts::text)', 'x.fresh::jsonb')}
             from jsonb_to_recordset($1::jsonb) as x(id text, title text, posts text, fresh text) where t.id = x.id::uuid`,
  draft_revisions: `update draft_revisions t set title = x.title,
             ${backupSql('md5(x.title)', 'md5(t.title)', 'x.fresh::jsonb')}
             from jsonb_to_recordset($1::jsonb) as x(draft_id text, seq int, title text, fresh text) where t.draft_id = x.draft_id::uuid and t.seq = x.seq`,
  draft_post_versions: `update draft_post_versions t set body = x.body::jsonb,
             ${backupSql('md5((x.body::jsonb)::text)', 'md5(t.body::text)', 'x.fresh::jsonb')}
             from jsonb_to_recordset($1::jsonb) as x(draft_id text, post_id text, seq int, body text, fresh text)
            where t.draft_id = x.draft_id::uuid and t.post_id = x.post_id and t.seq = x.seq`
}

/** The fields of one row's update, as text (null stays null). */
const WRITE_FIELDS = {
  drafts: (item, fresh) => ({ id: String(item.row.id), title: item.next.title, posts: JSON.stringify(item.next.posts), fresh: fresh ? JSON.stringify({ title: item.row.title, posts: item.row.posts }) : null }),
  draft_revisions: (item, fresh) => ({ draft_id: String(item.row.draft_id), seq: item.row.seq, title: item.next.title, fresh: fresh ? JSON.stringify({ title: item.row.title }) : null }),
  draft_post_versions: (item, fresh) => ({
    draft_id: String(item.row.draft_id), post_id: item.row.post_id, seq: item.row.seq, body: JSON.stringify(item.next.body), fresh: fresh ? JSON.stringify({ body: item.row.body }) : null
  })
}

/** The updates of one batch, one statement per table; resolves to the rows written, per table. */
async function writeRows(q, plan, result) {
  const written = { drafts: [], draft_revisions: [], draft_post_versions: [] }
  for (const table of TABLES) {
    const rows = []
    for (const item of plan[table]) {
      const job = writable(item, result, table)
      if (!job) continue
      rows.push(WRITE_FIELDS[table](item, job.fresh))
      written[table].push(item)
    }
    if (rows.length > 0) await q(WRITE_SQL[table], [JSON.stringify(rows)])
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

/**
 * Every row of the batch that has a live backup: the decrypted stored value must equal the backup (both in plain form). Counts go
 * to `counts[table]`; resolves to the set of draft ids with a row that differs. `accept(user)` picks the accounts that are checked.
 */
async function checkBackups(batch, users, deps, counts, accept) {
  const differing = new Set()
  const one = async (table, row, uid, draftId, liveForm, backupForm) => {
    if (!isLive(row.plain_backup) || !accept(users.get(uid))) return
    counts[table].with_backup++
    if (row.row_md5 !== row.plain_backup.sealed_md5) {
      counts[table].changed_since_apply++ // edited since the job wrote it: the backup is out of date, not wrong
      return
    }
    if (canon(await liveForm()) === canon(await backupForm())) counts[table].backup_equal++
    else {
      counts[table].backup_differs++
      differing.add(draftId)
    }
  }
  const owner = new Map(batch.drafts.map((row) => [id(row.id), id(row.user_id)]))
  for (const row of batch.drafts) {
    const [draftId, uid] = [id(row.id), id(row.user_id)]
    const form = async (title, posts) => [await plainValue(title, { userId: uid, draftId, postId: '', field: 'title' }, users.get(uid), deps), await plainPosts(posts, draftId, users.get(uid), uid, deps)]
    await one('drafts', row, uid, draftId, () => form(row.title, row.posts), () => form(row.plain_backup.title, row.plain_backup.posts))
  }
  for (const row of batch.revisions) {
    const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
    const where = { userId: uid, draftId, postId: '', field: 'title' }
    await one('draft_revisions', row, uid, draftId, () => plainValue(row.title, where, users.get(uid), deps), () => plainValue(row.plain_backup.title, where, users.get(uid), deps))
  }
  for (const row of batch.versions) {
    const [draftId, uid] = [id(row.draft_id), owner.get(id(row.draft_id))]
    await one('draft_post_versions', row, uid, draftId, () => plainPost(row.body, draftId, users.get(uid), uid, deps), () => plainPost(row.plain_backup.body, draftId, users.get(uid), uid, deps))
  }
  return differing
}

/**
 * Accounts set to `yes` keep no plain copy: after the read-back passed, their backups are deleted. A draft with a backup that does
 * not open to its sealed value keeps all its backups (counted as `backup_differs`). The only place this job deletes a backup.
 */
async function clearBackups(q, batch, users, differing, result) {
  const draftIds = batch.drafts.filter((row) => users.get(id(row.user_id)).mode === 'yes' && !differing.has(id(row.id))).map((row) => row.id)
  if (draftIds.length === 0) return
  const cleared = async (sql) => (await q(sql, [draftIds])).rows.length
  result.drafts.backups_cleared += await cleared('update drafts set plain_backup = null where id = any($1::uuid[]) and plain_backup is not null returning id')
  result.draft_revisions.backups_cleared += await cleared('update draft_revisions set plain_backup = null where draft_id = any($1::uuid[]) and plain_backup is not null returning draft_id')
  result.draft_post_versions.backups_cleared += await cleared('update draft_post_versions set plain_backup = null where draft_id = any($1::uuid[]) and plain_backup is not null returning draft_id')
}

function applyBatch(db, ids, state, deps) {
  return db.transaction(async (q) => {
    await q("set local lock_timeout = '5s'")
    await q("set local app.revision_mode = 'rewrite'") // the history trigger writes nothing while rows are rewritten
    const batch = await readBatch(q, ids, { lock: true })
    const users = await loadUsers(q, [...new Set(batch.drafts.map((row) => id(row.user_id)))], state.masters)
    // Rows that already have a backup (shadow and yes accounts): the sealed value must open to it, before anything is written.
    const result = { drafts: stats(), draft_revisions: stats(), draft_post_versions: stats() }
    const differing = await checkBackups(batch, users, deps, result, (user) => user.mode !== 'no')
    await ensureKeys(q, await planBatch(batch, users, { write: false, deps }), users, state)
    const plan = await planBatch(batch, users, { write: true, deps })
    for (const table of TABLES) add(result[table], plan.tally[table])
    const written = await writeRows(q, plan, result)
    const bad = await readBack(q, ids, written, users, deps)
    if (bad > 0) throw new BatchMismatch(`${bad} of ${TABLES.reduce((n, table) => n + written[table].length, 0)} rows of this batch did not read back the same; the batch was rolled back`)
    await clearBackups(q, batch, users, differing, result)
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

/**
 * Locked drafts are never rewritten (their text is sealed in the browser), but an account set to `yes` keeps no plain copy of
 * them either: a backup made while the account was `shadow` is deleted here. Only the backup column changes. This pass uses
 * the same `--batch` size and counts against `--max-batches` (the batches left after the unlocked ones), so a small trial run
 * deletes a small number of copies.
 */
async function clearLockedBackups(db, options, report) {
  const yes = `d.locked and exists (select 1 from users u ${flagJoin('encryption')} where u.id = d.user_id and ${encryptionModeSql()} = 'yes')`
  for (let n = report.batches; n < options.maxBatches; n++) {
    const { rows } = await db.query(
      `select d.id from drafts d where ${yes}
          and (d.plain_backup is not null
               or exists (select 1 from draft_revisions r where r.draft_id = d.id and r.plain_backup is not null)
               or exists (select 1 from draft_post_versions v where v.draft_id = d.id and v.plain_backup is not null))
        order by d.id limit $1`,
      [options.batch]
    )
    if (rows.length === 0) return
    const ids = rows.map((row) => row.id)
    let total = 0
    await db.transaction(async (q) => {
      await q("set local lock_timeout = '5s'")
      await q("set local app.revision_mode = 'rewrite'")
      // Check again inside the transaction: the draft is still locked and its owner's flag is still `yes` (a switch back to
      // `shadow` since the select above keeps the backups). The rows stay locked until the commit.
      const still = (await q(`select d.id from drafts d where d.id = any($1::uuid[]) and ${yes} order by d.id for update of d`, [ids])).rows.map((row) => row.id)
      if (still.length === 0) return
      const cleared = async (sql) => (await q(sql, [still])).rows.length
      const revisions = await cleared('update draft_revisions set plain_backup = null where draft_id = any($1::uuid[]) and plain_backup is not null returning draft_id')
      const versions = await cleared('update draft_post_versions set plain_backup = null where draft_id = any($1::uuid[]) and plain_backup is not null returning draft_id')
      const drafts = await cleared('update drafts set plain_backup = null where id = any($1::uuid[]) and plain_backup is not null returning id')
      report.tables.draft_revisions.backups_cleared += revisions
      report.tables.draft_post_versions.backups_cleared += versions
      report.tables.drafts.backups_cleared += drafts
      total = revisions + versions + drafts
    })
    report.batches++
    // A batch that clears nothing would select the same drafts again: stop, so the pass can never loop forever.
    if (total === 0) return
  }
}

/**
 * Dry run: how many locked-draft backups an apply would clear (rows with a backup, of locked drafts of `yes` accounts).
 * `limit` is the number of drafts the cleanup pass can reach (batch size times the batches left after the unlocked ones),
 * taken in the same id order the pass uses; null counts all of them.
 */
async function countLockedBackups(db, limit) {
  const yes = `d.locked and exists (select 1 from users u ${flagJoin('encryption')} where u.id = d.user_id and ${encryptionModeSql()} = 'yes')`
  const picked = `select d.id from drafts d where ${yes}
      and (d.plain_backup is not null
           or exists (select 1 from draft_revisions r where r.draft_id = d.id and r.plain_backup is not null)
           or exists (select 1 from draft_post_versions v where v.draft_id = d.id and v.plain_backup is not null))
    order by d.id limit $1`
  // One statement for the three counts (#893).
  const { rows } = await db.query(
    `select (select count(*) from drafts where plain_backup is not null and id in (${picked})) as drafts,
            (select count(*) from draft_revisions where plain_backup is not null and draft_id in (${picked})) as draft_revisions,
            (select count(*) from draft_post_versions where plain_backup is not null and draft_id in (${picked})) as draft_post_versions`,
    [limit]
  )
  return { drafts: Number(rows[0].drafts), draft_revisions: Number(rows[0].draft_revisions), draft_post_versions: Number(rows[0].draft_post_versions) }
}

async function apply(db, options, report) {
  const state = await prepareApply(db, options.env)
  await eachBatch(db, options, async (ids) => {
    try {
      const result = await applyBatch(db, ids, state, options.deps)
      for (const table of TABLES) add(report.tables[table], result[table])
      report.batches++
      if (TABLES.some((table) => result[table].blocked_rows > 0)) report.stopped = 'blocked rows: a row has a live backup and plain values again'
      else if (TABLES.some((table) => result[table].backup_differs > 0)) report.stopped = 'a sealed value does not open to its plain backup (counts in backup_differs)'
    } catch (error) {
      if (!(error instanceof BatchMismatch)) throw error
      report.stopped = error.message
      report.rolled_back_batches++
      return false
    }
    return !report.stopped
  })
  if (!report.stopped) await clearLockedBackups(db, options, report)
}

// ---- Verify ------------------------------------------------------------------------------------------------------

async function verify(db, options, report) {
  const { masters } = await prepareVerify(db, options.env)
  for (const table of TABLES) Object.assign(report.tables[table], { opened_ok: 0, failed_to_open: 0 })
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

    await checkBackups(batch, users, deps, report.tables, () => true)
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

// draft_marks.quote and draft_marks.note: sealed on write by server/routes/marks.js; the job does not seal old plain marks, which are short-lived.
// draft_marks.target and draft_marks.options (#1147) are app words: what the mark is on and a diagram's language and direction.
// writing_rules.body and draft_rule_verdicts.body (#1053): sealed on write too, and like marks not touched by the job.
// custom_mark_kinds.body and mark_history.note (#1148): sealed on write (a history note is the mark's note as it was stored; quote_check is a digest).
const SEALED_COLUMNS = new Set(['drafts.title', 'drafts.posts', 'draft_revisions.title', 'draft_post_versions.body', 'draft_marks.quote', 'draft_marks.note', 'writing_rules.body', 'draft_rule_verdicts.body', 'custom_mark_kinds.body', 'mark_history.note', 'mark_history.quote_check', 'bot_hooks.sender_key'])
// Columns that hold text a person typed (not draft text) and are stored plain. A follow-up task decides what to seal.
const USER_TEXT_COLUMNS = new Set(['drafts.last_label', 'draft_revisions.label', 'drafts.last_actor_name', 'draft_revisions.actor_name', 'api_tokens.name', 'oauth_clients.client_name', 'users.name', 'bot_hooks.label', 'mark_hook_deliveries.bot_label'])
// Text an admin wrote about an account or an action (not text of the account's owner).
const ADMIN_TEXT_COLUMNS = new Set(['users.suspended_reason', 'admin_audit.details'])
// Text or jsonb columns that hold no user text: identifiers, hashes, key material, counters, labels the app writes itself.
const NOT_USER_TEXT = new Set([
  'admin_audit.action', 'admin_audit.actor_login', 'admin_audit.outcome', 'admin_audit.target_login', 'api_tokens.created_via',
  'api_tokens.token_hash', 'api_tokens.token_prefix', 'data_key_masters.fingerprint', 'draft_post_versions.post_id', 'draft_revisions.actor_kind',
  'draft_revisions.post_order', 'drafts.last_actor_kind', 'image_files.url', 'image_upload_links.post_id',
  'image_upload_links.token_hash', 'metrics_alert_state.kind', 'metrics_daily.buckets', 'metrics_daily.caller', 'metrics_daily.op', 'metrics_daily.route',
  'metrics_hourly.buckets', 'metrics_hourly.caller', 'metrics_hourly.op', 'metrics_hourly.route', 'oauth_clients.client_id', 'oauth_clients.kind',
  'oauth_clients.redirect_uris', 'oauth_codes.code_challenge', 'oauth_codes.code_hash', 'oauth_codes.redirect_uri', 'oauth_grants.admin_pending_hash',
  'oauth_grants.client_id', 'oauth_grants.resource', 'oauth_grants.scope', 'oauth_tokens.kind', 'oauth_tokens.retry_pair', 'oauth_tokens.token_hash', 'ops_daily.kind', 'ops_daily.name',
  'ops_daily.source', 'ops_daily.status', 'ops_events.attrs', 'ops_events.id', 'ops_events.kind', 'ops_events.link', 'ops_events.name', 'ops_events.source',
  'ops_events.status', 'revoked_sessions.jti', 'schema_migrations.name', 'share_link_views.country', 'share_link_views.dedupe_key', 'share_link_views.format',
  'share_link_views.ip_prefix', 'share_link_views.link_ref', 'share_link_views.ua_summary', 'share_tokens.snapshot', 'user_data_keys.wrapped', 'user_keys.proof_hash',
  'user_keys.public_key', 'user_keys.salt', 'user_keys.wrapped_private', 'user_keys.wrapped_private_recovery', 'users.avatar_url', 'users.login',
  'users.ui_flags', 'feature_flags.name', 'feature_flags.audience', 'feature_flags.value',
  'draft_marks.post_id', 'draft_marks.kind', 'draft_marks.target', 'draft_marks.options', 'writing_rules.default_key', 'writing_rules.test_result', 'draft_rule_verdicts.rule_ref', 'draft_rule_verdicts.judge',
  'custom_mark_kinds.targets', 'mark_history.kind', 'mark_history.target', 'mark_history.closed_as', 'mark_history.post_id', 'mark_history.options', 'bot_hooks.url',
  'mark_hook_deliveries.status', 'mark_hook_deliveries.error_code', 'mark_hook_deliveries.marks_etag', 'mark_hook_deliveries.mark_ids', 'mark_hook_requests.input'
])

// The text, varchar, json, jsonb and array columns of the base tables (plain and partitioned) of the public schema: the list
// information_schema.columns gives for those data types (#893 checks both give the same list), read from pg_catalog because the
// information_schema views cost several times more. A domain counts as its base type, as information_schema reports it.
export const OTHER_COLUMNS_SQL = `
  select c.relname::text as table_name, a.attname::text as column_name
    from pg_catalog.pg_attribute a
    join pg_catalog.pg_class c on c.oid = a.attrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_type ty on ty.oid = a.atttypid
    left join pg_catalog.pg_type bt on ty.typtype = 'd' and bt.oid = ty.typbasetype
   where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
     and ((coalesce(bt.typelem, ty.typelem) <> 0 and coalesce(bt.typlen, ty.typlen) = -1)
          or coalesce(bt.oid, ty.oid) in ('text'::regtype, 'varchar'::regtype, 'json'::regtype, 'jsonb'::regtype))
   order by c.relname, a.attname`

/**
 * Text, jsonb and array columns outside the sealed set. `user_text_unsealed` holds user-written text and `admin_text_unsealed` text an admin wrote (each with the number of non-empty
 * values, never a value); `unclassified` are columns this job does not know yet: a new one means a follow-up task must decide.
 */
export async function otherColumns(query) {
  const { rows } = await query(OTHER_COLUMNS_SQL)
  const out = { user_text_unsealed: [], admin_text_unsealed: [], unclassified: [] }
  const counted = []
  for (const { table_name: table, column_name: column } of rows) {
    const name = `${table}.${column}`
    if (SEALED_COLUMNS.has(name) || column === 'plain_backup' || NOT_USER_TEXT.has(name)) continue
    const group = USER_TEXT_COLUMNS.has(name) ? out.user_text_unsealed : ADMIN_TEXT_COLUMNS.has(name) ? out.admin_text_unsealed : null
    if (group) {
      const entry = { column: name, non_empty_values: 0 }
      group.push(entry)
      counted.push({ entry, table, column })
    } else out.unclassified.push(name)
  }
  // Every count in one statement (#893), one subquery per column, in the same order.
  if (counted.length > 0) {
    const parts = counted.map(({ table, column }, i) => `(select count(*) filter (where "${column}" is not null and "${column}"::text <> '') from "${table}") as n${i}`)
    const { rows: [n] } = await query(`select ${parts.join(', ')}`)
    counted.forEach(({ entry }, i) => (entry.non_empty_values = Number(n[`n${i}`])))
  }
  return out
}

// ---- Entry points ------------------------------------------------------------------------------------------------

/**
 * Runs one mode and resolves to the report (counts only). `deps.seal` and `deps.open` exist for tests (a forced mismatch).
 * `report.stopped` is set when a batch was rolled back or a row was blocked (exit 2).
 */
export async function runJob(db, { mode = 'dry-run', batch = 100, maxBatches = Infinity, offset = 0, env = process.env, deps = {} } = {}) {
  if (!JOB_MODES.includes(mode)) throw new UsageError(`Unknown mode: ${mode}`)
  if (!Number.isInteger(batch) || batch < 1 || batch > 1000) throw new UsageError('--batch must be a whole number from 1 to 1000')
  if (!Number.isInteger(offset) || offset < 0) throw new UsageError('offset must be a whole number from 0')
  const options = { batch, maxBatches, offset, env, deps: { seal: sealValue, open: openSealed, ...deps } }
  const report = {
    mode, batch_size: batch, batches: 0, rolled_back_batches: 0, stopped: null,
    locked_drafts_skipped: Number((await db.query('select count(*) as n from drafts where locked')).rows[0].n),
    tables: { drafts: stats(), draft_revisions: stats(), draft_post_versions: stats() }
  }
  if (mode === 'dry-run') {
    await dryRun(db, options, report)
    const left = options.maxBatches - report.batches
    report.locked_backups_to_clear = await countLockedBackups(db, Number.isFinite(left) ? Math.max(0, left) * options.batch : null)
    if (Number.isFinite(left)) report.locked_backups_total = await countLockedBackups(db, null)
  }
  if (mode === 'apply') await apply(db, options, report)
  if (mode === 'verify') await verify(db, options, report)
  if (mode === 'restore-plain') await restore(db, options, report)
  report.other_columns = await otherColumns(db.query)
  return report
}


/** The most drafts one in-app step reads (#771): one bounded batch per call, well under the function time limit. */
export const STEP_MAX_BATCH = 100

/**
 * One in-app step (#771): `runJob` with one batch of unlocked drafts, starting `offset` drafts in (id order). Resolves to the
 * report plus `next_offset` (pass it to the next call), `unlocked_drafts` and `work_left`. An apply step past the last unlocked
 * draft runs one batch of the locked-draft backup cleanup instead. A stopped step keeps `next_offset` at `offset`.
 * Counts only, like runJob. Drafts created, deleted or locked between calls can shift the offset: the final verify and a
 * dry run from offset 0 show what is left.
 */
export async function runStep(db, { mode = 'dry-run', batch = STEP_MAX_BATCH, offset = 0, env = process.env, deps = {} } = {}) {
  if (!Number.isInteger(batch) || batch < 1 || batch > STEP_MAX_BATCH) throw new UsageError(`batch must be a whole number from 1 to ${STEP_MAX_BATCH}`)
  if (!Number.isInteger(offset) || offset < 0) throw new UsageError('offset must be a whole number from 0')
  const report = await runJob(db, { mode, batch, maxBatches: 1, offset, env, deps })
  const unlocked = Number((await db.query('select count(*) as n from drafts where not locked')).rows[0].n)
  const nextOffset = report.stopped ? offset : Math.min(offset + batch, Math.max(unlocked, offset))
  let lockedLeft = 0
  if (mode === 'apply' && !report.stopped) lockedLeft = Object.values(await countLockedBackups(db, null)).reduce((sum, n) => sum + n, 0)
  return { ...report, offset, next_offset: nextOffset, unlocked_drafts: unlocked, work_left: Boolean(report.stopped) || nextOffset < unlocked || lockedLeft > 0 }
}
