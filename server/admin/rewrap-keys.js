// "Re-wrap user keys" (E273 task H13c, #756; design note #389, section 6.1, the S3 model). After the owner adds
// DRAFT_MASTER_KEY_<n+1>, this opens each user key under its old master and wraps it under the active (highest) one.
// Only the 32-byte user keys change; no draft row is touched. Dry run first (counts only), then apply: batches of 500,
// one UPDATE per batch, so a failure in a batch writes nothing of it and the run stops. Re-runnable: a second apply
// finds nothing to move. Answers and audit rows hold counts and master numbers only, never a key or a wrapped key.
import { query } from '../db.js'
import { HttpError, json } from '../http.js'
import { loadMasters, unwrapUserKey, wrapUserKey } from '../data-crypto.js'
import { sealingGate } from '../data-keys.js'
import { recordAdminAction } from './audit.js'

const REWRAP_BATCH = 500
const ACTION = 'rewrap_user_keys'

const countsSql = 'select coalesce(jsonb_object_agg(master_no::text, n), \'{}\'::jsonb) as counts from (select master_no, count(*)::int as n from user_data_keys group by master_no) c'

/**
 * The variables the owner may now remove: each master below the active one that is set and wraps no user key.
 * `counts` is { "<master_no>": n }. Removing is the owner's step; the app never does it.
 */
export function removableMasters(setNumbers, active, counts) {
  if (active === null) return []
  return setNumbers.filter((no) => no < active && !(counts[String(no)] > 0)).sort((a, b) => a - b).map((no) => `DRAFT_MASTER_KEY_${no}`)
}

/** What to log about a failed batch: the database error code (5 characters) or the error class; never the message or a value. */
const errorKind = (error) => (/^[0-9A-Z]{5}$/.test(error?.code ?? '') ? `code ${error.code}` : `class ${/^\w{1,60}$/.test(error?.name ?? '') ? error.name : 'unknown'}`)

/** The masters and the counts before a run. Refuses when no master is set or the gate fails closed (a wrong value). */
async function prepare() {
  const gate = await sealingGate(query)
  if (gate.failClosed) throw new HttpError(503, `Re-wrap is not possible now: ${gate.reason}`) // names a variable, never a value
  let loaded
  try {
    loaded = await loadMasters()
  } catch (error) {
    throw new HttpError(503, `Re-wrap is not possible now: ${error.message}`)
  }
  if (loaded.active === null) throw new HttpError(409, 'No master key is set (DRAFT_MASTER_KEY_1), so there is nothing to re-wrap.')
  const counts = (await query(countsSql)).rows[0].counts
  return { ...loaded, counts }
}

/** What a run would do or did, from the counts: keys to move, and keys whose master is not set (they cannot be opened here). */
function plan({ masters, active, counts }) {
  const movable = Object.entries(counts).filter(([no]) => Number(no) !== active && masters.has(Number(no)))
  const unset = Object.fromEntries(Object.entries(counts).filter(([no]) => !masters.has(Number(no))))
  return { to_rewrap: movable.reduce((sum, [, n]) => sum + n, 0), from_masters: movable.map(([no]) => Number(no)), no_master_set: unset }
}

/**
 * One batch: up to `size` user keys under an old master that is set, after the cursor. Each is unwrapped and wrapped
 * under the active master in memory; then one UPDATE writes them all (a row moved meanwhile by another run is left as is).
 * An unwrap that fails throws before the UPDATE, so nothing of the batch is written.
 */
async function rewrapBatch({ masters, active }, from, after, size) {
  const { rows } = await query(
    `select user_id, key_no, master_no, wrapped from user_data_keys
      where master_no = any($1::int[]) and ($2::uuid is null or (user_id, key_no) > ($2::uuid, $3::int))
      order by user_id, key_no limit $4`,
    [from, after?.user_id ?? null, after?.key_no ?? 0, size]
  )
  if (rows.length === 0) return { rows, moved: 0 }
  const wrapped = []
  for (const row of rows) {
    const raw = await unwrapUserKey(masters, { ...row, userId: row.user_id })
    try {
      wrapped.push(await wrapUserKey(masters.get(active), { userId: row.user_id, keyNo: row.key_no }, raw))
    } finally {
      raw.fill(0)
    }
  }
  const { rows: moved } = await query(
    `update user_data_keys u set master_no = $5, wrapped = v.wrapped
       from unnest($1::uuid[], $2::int[], $3::int[], $4::text[]) as v(user_id, key_no, old_master, wrapped)
      where u.user_id = v.user_id and u.key_no = v.key_no and u.master_no = v.old_master
      returning u.user_id`,
    [rows.map((r) => r.user_id), rows.map((r) => r.key_no), rows.map((r) => r.master_no), wrapped, active]
  )
  return { rows, moved: moved.length }
}

/**
 * The route body: `{ dry_run }` (default true). A dry run reads counts and writes nothing. An apply re-wraps in batches
 * and writes one audit row (done or failed) with the counts. `batchSize` is for tests only; the route always uses 500.
 */
export async function rewrapUserKeys(admin, body, { batchSize = REWRAP_BATCH } = {}) {
  if (body?.dry_run !== undefined && typeof body.dry_run !== 'boolean') throw new HttpError(400, 'dry_run must be true or false.')
  const dryRun = body?.dry_run !== false
  const state = await prepare()
  const before = plan(state)
  const base = { active_master: state.active, user_keys_by_master: state.counts, ...before }
  if (dryRun) return json({ dry_run: true, ...base, removable_masters: removableMasters([...state.masters.keys()], state.active, state.counts) })

  const actor = { uid: admin.uid, gh: admin.gh, login: admin.login, surface: admin.surface }
  let rewrapped = 0
  let batches = 0
  let failure = null
  let after = null
  if (before.from_masters.length) {
    for (;;) {
      let batch
      try {
        batch = await rewrapBatch(state, before.from_masters, after, batchSize)
      } catch (error) {
        // The message names a key number or a variable, never a value; the batch wrote nothing.
        failure = error?.name === 'DataCryptoError' ? error.message : 'A database statement failed'
        console.error(`[admin] re-wrap stopped at batch ${batches + 1}: ${failure} (${errorKind(error)})`)
        break
      }
      if (batch.rows.length === 0) break
      batches += 1
      rewrapped += batch.moved
      after = batch.rows.at(-1)
      if (batch.rows.length < batchSize) break
    }
  }
  const counts = (await query(countsSql)).rows[0].counts
  const result = {
    dry_run: false,
    active_master: state.active,
    rewrapped,
    batches,
    failed: failure,
    user_keys_by_master: counts,
    removable_masters: removableMasters([...state.masters.keys()], state.active, counts)
  }
  const details = { active_master: state.active, rewrapped, batches, failed: failure, user_keys_by_master: counts }
  await recordAdminAction(query, { actor, action: ACTION, outcome: failure ? 'failed' : 'done', details })
  if (failure) {
    return json({ ...result, error: `Re-wrap stopped: ${failure}. ${rewrapped} user keys were re-wrapped; the failed batch wrote nothing. Run it again after the fix.` }, 500)
  }
  return json(result)
}
