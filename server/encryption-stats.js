// Encryption at rest, as counts (E273 task H14 follow-up, #764). For one user or for every user: how many rows of each table that holds
// draft text are plain, sealed with the user's current key, sealed with another key, and how many hold a live plain backup (migration 022).
// The SQL reads only the shape of a stored value (the `xenc1:<key no>:` prefix). It never returns a value, a key or a backup: counts only.
// A row counts once: `plain` when any of its values is plain, else `older` when any is sealed with a key that is not the user's
// current one, else `current` when it holds sealed values. A row without text is only in `rows`. Locked drafts and their history are
// sealed in the browser and are left out of those four counts (as in scripts/encrypt-drafts.mjs), but a plain copy kept for a locked draft
// (shadow and no keep it when a draft is locked) is counted in `locked_with_backup`. `with_backup` follows the job's live-backup rule
// (a restored copy is not live); a restored copy still holds plain text on disk, so rows that have one are counted in `restored_backup`.
// Together no plain copy goes unseen.
import { query } from './db.js'
import { SEALED_RE } from './data-crypto.js'
import { encryptionModeSql, flagJoin } from './admin/flag-sql.js'

export const ENCRYPTION_MODES = ['shadow', 'no', 'yes']

// The full envelope the reader accepts (looksSealed), so plain text that only starts with `xenc1:1:` stays plain.
const SEALED = `'${SEALED_RE.source}'`
const jsonString = (value, key) => `case when jsonb_typeof(${value}->'${key}') = 'string' then ${value}->>'${key}' end`
// Blank like the job (scripts/encrypt-drafts.mjs: /^\s*$/): any whitespace, not only spaces.
const blank = (text) => `case when ${text} ~ '^\\s*$' then null else ${text} end`

// Each source gives one row per stored row: `uid`, `backup` and a lateral list `vals` of its text values.
const SOURCES = {
  drafts: `
    from drafts r
    cross join lateral (
      select r.title as val
      union all select ${jsonString('p', 'text')} from jsonb_array_elements(case when jsonb_typeof(r.posts) = 'array' then r.posts else '[]'::jsonb end) p
      union all select ${blank(jsonString('p', 'embeddedTweet'))} from jsonb_array_elements(case when jsonb_typeof(r.posts) = 'array' then r.posts else '[]'::jsonb end) p
    ) v
    where not r.locked`,
  draft_revisions: `
    from draft_revisions r join drafts d on d.id = r.draft_id
    cross join lateral (select r.title as val) v
    where not d.locked and r.title is not null`,
  draft_post_versions: `
    from draft_post_versions r join drafts d on d.id = r.draft_id
    cross join lateral (
      select ${jsonString('r.body', 'text')} as val
      union all select ${blank(jsonString('r.body', 'embeddedTweet'))}
    ) v
    where not d.locked and r.body is not null`
}
const OWNER = { drafts: 'r.user_id', draft_revisions: 'd.user_id', draft_post_versions: 'd.user_id' }
const ROW = { drafts: 'r.id::text', draft_revisions: "r.draft_id::text || ':' || r.seq::text", draft_post_versions: "r.draft_id::text || ':' || r.post_id::text || ':' || r.seq::text" }

const TABLES = Object.keys(SOURCES)

const emptyCounts = () => ({ rows: 0, plain: 0, current: 0, older: 0, with_backup: 0, restored_backup: 0, locked_with_backup: 0 })

// Rows of locked drafts (and their history) that still hold a live plain copy.
const LOCKED = {
  drafts: 'from drafts r where r.locked',
  draft_revisions: 'from draft_revisions r join drafts d on d.id = r.draft_id where d.locked',
  draft_post_versions: 'from draft_post_versions r join drafts d on d.id = r.draft_id where d.locked'
}

/** The counts of one table, per user: the four kinds of rows, live and restored backups. Reads the `keys` CTE of COUNTS_SQL. */
const tableCounts = (table) => `
  select '${table}'::text as tbl, false as locked, uid::text as uid, count(*)::int as rows,
         (count(*) filter (where n_plain > 0))::int as plain,
         (count(*) filter (where n_plain = 0 and n_older > 0))::int as older,
         (count(*) filter (where n_plain = 0 and n_older = 0 and n_current > 0))::int as current,
         (count(*) filter (where backup))::int as with_backup,
         (count(*) filter (where restored))::int as restored_backup,
         null::int as n
    from (
      select uid, row_id, bool_or(backup) as backup, bool_or(restored) as restored,
             count(*) filter (where val is not null and key_no is null) as n_plain,
             count(*) filter (where key_no is not null and key_no is distinct from k.current_no) as n_older,
             count(*) filter (where key_no is not null and key_no = k.current_no) as n_current
        from (
          select ${OWNER[table]} as uid, ${ROW[table]} as row_id,
                 (r.plain_backup is not null and coalesce(r.plain_backup->>'restored', '') <> 'true') as backup,
                 (r.plain_backup is not null and r.plain_backup->>'restored' = 'true') as restored,
                 v.val, case when v.val ~ ${SEALED} then split_part(v.val, ':', 2)::int end as key_no
            ${SOURCES[table]} and ($1::uuid is null or ${OWNER[table]} = $1::uuid)
        ) vals left join keys k on k.user_id = vals.uid
       group by uid, row_id
    ) per_row group by uid`

/** The rows of locked drafts (and their history) of one table that hold a plain copy, per user. */
const lockedCounts = (table) => `
  select '${table}'::text as tbl, true as locked, ${OWNER[table]}::text as uid, null::int, null::int, null::int, null::int, null::int, null::int, count(*)::int as n
    ${LOCKED[table]}
     and r.plain_backup is not null -- any copy, restored or not: it is still plain text on disk (as in lock.js and the job)
     and ($1::uuid is null or ${OWNER[table]} = $1::uuid) group by 3`

// Every count of the three tables in one statement (#893): one part per table and kind, the same SQL each part ran on its own.
const COUNTS_SQL = `with keys as (select user_id, max(key_no) as current_no from user_data_keys group by user_id)
  ${TABLES.flatMap((table) => [tableCounts(table), lockedCounts(table)]).join('\n  union all')}`

/** `{ [user id]: { drafts: counts, draft_revisions: counts, draft_post_versions: counts } }` for one user, or for every user with a row. */
async function countsByUser(run, userId) {
  const found = new Map()
  const { rows } = await run(COUNTS_SQL, [userId ?? null])
  for (const row of rows) {
    const entry = found.get(row.uid) ?? Object.fromEntries(TABLES.map((name) => [name, emptyCounts()]))
    const table = row.tbl
    if (row.locked) entry[table] = { ...entry[table], locked_with_backup: row.n }
    else entry[table] = { ...entry[table], rows: row.rows, plain: row.plain, current: row.current, older: row.older, with_backup: row.with_backup, restored_backup: row.restored_backup }
    found.set(row.uid, entry)
  }
  return found
}

const addCounts = (a, b) => Object.fromEntries(Object.keys(a).map((key) => [key, a[key] + b[key]]))
const zeroTables = () => Object.fromEntries(TABLES.map((name) => [name, emptyCounts()]))
const totalOf = (tables) => TABLES.reduce((sum, name) => addCounts(sum, tables[name]), emptyCounts())

const MODE_SQL = encryptionModeSql({ u: 'users' })
const MODE_FROM = `users ${flagJoin('encryption')}`

/** One account's own counts: `{ mode, tables, total }`. Counts only. */
export async function userEncryptionStats(userId, run = query) {
  const [{ rows }, counts] = await Promise.all([run(`select ${MODE_SQL} as mode from ${MODE_FROM} where users.id = $1`, [userId]), countsByUser(run, userId)])
  const tables = counts.get(String(userId).toLowerCase()) ?? zeroTables()
  return { mode: rows[0]?.mode ?? 'shadow', tables, total: totalOf(tables) }
}

const MAX_USERS = 500

/** Every account: `{ total, tables, users: [{ id, login, mode, tables, total }], users_truncated }`. Counts only. */
export async function adminEncryptionStats(run = query) {
  const [{ rows: users }, counts] = await Promise.all([
    run(`select users.id::text as id, users.login, ${MODE_SQL} as mode from ${MODE_FROM} order by users.created_at, users.id limit ${MAX_USERS + 1}`),
    countsByUser(run, null)
  ])
  const listed = users.slice(0, MAX_USERS).map((user) => {
    const tables = counts.get(user.id) ?? zeroTables()
    return { id: user.id, login: user.login, mode: user.mode, tables, total: totalOf(tables) }
  })
  const tables = zeroTables()
  // Every account, not only the listed ones.
  const { rows: modeRows } = await run(`select ${MODE_SQL} as mode, count(*)::int as n from ${MODE_FROM} group by 1`)
  const modes = { shadow: 0, no: 0, yes: 0 }
  for (const row of modeRows) modes[row.mode] = row.n
  for (const userTables of counts.values()) for (const name of TABLES) tables[name] = addCounts(tables[name], userTables[name])
  return { modes, tables, total: totalOf(tables), users: listed, users_truncated: users.length > MAX_USERS }
}
