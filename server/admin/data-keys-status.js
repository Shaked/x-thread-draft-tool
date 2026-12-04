// Admin status lines for server-key encryption (E273 tasks H13a2, #677, and H13b, #389). Counts, master numbers and
// 16-hex master fingerprints only: never a key, a wrapped key or any draft text or id. Reading it works out the sealing
// gate of this instance (server/data-keys.js), as the first write would.
import { query } from '../db.js'
import { collisionScan, loadMasters } from '../data-crypto.js'
import { sealingGate } from '../data-keys.js'
import { removableMasters } from './rewrap-keys.js'

export async function dataKeysStatus() {
  let masters = []
  let masterError = null
  try {
    masters = [...(await loadMasters()).masters.values()].map(({ no, fingerprint }) => ({ master_no: no, fingerprint }))
  } catch (error) {
    masterError = error.message // names the variable, never its value
  }
  const gate = await sealingGate(query)
  const { rows } = await query(
    `select (select min(sealing_on_since) from data_key_masters) as sealing_on_since,
            coalesce((select jsonb_agg(jsonb_build_object('master_no', master_no, 'fingerprint', fingerprint) order by master_no) from data_key_masters), '[]'::jsonb) as stored_masters,
            coalesce((select jsonb_object_agg(master_no::text, n) from (select master_no, count(*)::int as n from user_data_keys group by master_no) c), '{}'::jsonb) as user_keys_by_master,
            (select to_jsonb(a) from (select created_at, outcome, details from admin_audit where action = 'rewrap_user_keys' order by created_at desc limit 1) a) as last_rewrap`
  )
  const scan = await collisionScan(query)
  return {
    // 'on': new writes are sealed; 'off': plain writes; 'off (bad master value)': plain writes because a master value is
    // not a key and the cutover has not happened; 'failed closed': writes answer 503 until the master is right.
    sealing: gate.on ? 'on' : gate.failClosed ? 'failed closed' : gate.badMaster ? 'off (bad master value)' : 'off',
    sealing_reason: gate.reason, // names a variable or a count, never a value
    sealing_on_since: rows[0].sealing_on_since,
    masters_set: masters,
    masters_error: masterError,
    masters_stored: rows[0].stored_masters,
    user_keys_by_master: rows[0].user_keys_by_master,
    // The variables the owner may now remove (#756): set, below the active master, and wrapping no user key. Never automatic.
    removable_masters: removableMasters(masters.map((m) => m.master_no), masters.length ? Math.max(...masters.map((m) => m.master_no)) : null, rows[0].user_keys_by_master),
    last_rewrap: rows[0].last_rewrap, // counts and master numbers only
    collisions: scan
  }
}
