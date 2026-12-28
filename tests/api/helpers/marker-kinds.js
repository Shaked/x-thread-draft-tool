import { afterEach, beforeEach, vi } from 'vitest'
import { resetSealingGate } from '../../../server/data-keys.js'
import { call, db } from './lock-draft.js'
import { useMarksSetup } from './marks.js'

export const setKinds = (value) =>
  db.pg.query("insert into feature_flags (name, audience, value) values ('mark_kinds', 'all', $1) on conflict (name) do update set audience = 'all', value = excluded.value", [value])
export const send = async (path, options) => {
  const res = await call(path, options)
  return { status: res.status, ...(await res.json()) }
}
export const add = (marker, options) => send('/mark-kinds', { method: 'POST', body: marker, ...options })
export const history = async () => (await db.pg.query('select * from mark_history order by created_at, id')).rows

export function useMarkersSetup() {
  useMarksSetup()
  beforeEach(async () => {
    process.env.DRAFT_MASTER_KEY_1 = Buffer.alloc(32, 7).toString('base64')
    resetSealingGate()
    await setKinds('on')
  })
  afterEach(async () => {
    delete process.env.DRAFT_MASTER_KEY_1
    delete process.env.TYPESAFE_API_KEY
    resetSealingGate()
    vi.unstubAllGlobals()
    await db.pg.query('delete from judge_calls')
  })
}
