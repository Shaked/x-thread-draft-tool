// @vitest-environment node
// #956: locking a draft clears the plain backup copies only for an account whose encryption mode is yes, and the mode follows the audience of
// the encryption flag: the admin account gets the value of the flag under audience admin, a normal account only under audience all.
import { describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { swapDraft } from '../../src/utils/lockDraft.js'
import { MARK, MARK_HE, db, carol, key, plainDraftWithHistory, useLockDraftSetup } from './helpers/lock-draft.js'

useLockDraftSetup()

const BACKUPS = 'select (select count(*)::int from drafts where plain_backup is not null) as drafts'

async function lockWith(audience, value, ui = {}) {
  await db.setFlagConfig('encryption', audience, value)
  await db.pg.query('update users set ui_flags = $2::jsonb where id = $1', [carol.id, JSON.stringify(ui)])
  const { id } = await plainDraftWithHistory()
  const copy = JSON.stringify({ title: `${MARK} backup`, posts: [{ id: 'a', text: `${MARK_HE} backup` }] })
  await db.pg.query('update drafts set plain_backup = $2::jsonb where id = $1', [id, copy])
  await swapDraft(id, true, key)
  const kept = (await db.pg.query(BACKUPS)).rows[0].drafts
  await db.setFlagConfig('encryption', 'admin', 'shadow')
  await db.pg.query("update users set ui_flags = '{}'::jsonb where id = $1", [carol.id])
  return kept
}

describe('locking follows the audience of the encryption flag (#956)', () => {
  it.each([
    ['admin', 'yes', {}, 1],
    ['none', 'yes', {}, 1],
    ['all', 'yes', {}, 0],
    ['all', 'no', {}, 1],
    ['admin', 'yes', { encryption: 'yes' }, 0],
    ['none', 'yes', { encryption: 'yes' }, 1]
  ])('audience %s with value %s and an own value %j for a normal account: %s backup copies stay', async (audience, value, ui, kept) => {
    expect(await lockWith(audience, value, ui)).toBe(kept)
  })
})
