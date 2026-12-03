// @vitest-environment node
// E273 task H13b (#389) with #400: a draft whose text is sealed with the server key can be locked, and an unlock stores the
// text the browser opened sealed with the server key again: the draft, every revision title and every post row. The test
// plays the browser with its own code (src/utils/lockDraft.js); the setup is in helpers/lock-draft.js. Fake data and keys.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { swapDraft } from '../../src/utils/lockDraft.js'
import { SEALED_RE } from '../../server/data-crypto.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { MARK, MARK_HE, db, key, allTables, draftState, plainDraftWithHistory, history, plainOf, useLockDraftSetup } from './helpers/lock-draft.js'

useLockDraftSetup()

beforeEach(async () => {
  process.env.DRAFT_MASTER_KEY_1 = Buffer.alloc(32, 11).toString('base64') // fake, constant
  resetSealingGate()
  await db.pg.query('delete from data_key_masters')
})

afterEach(() => {
  delete process.env.DRAFT_MASTER_KEY_1
  resetSealingGate()
})

describe('lock and unlock with server-key sealing on (H13b)', () => {
  it('a server-key draft locks; the unlock seals every value with the server key; the history reads the same; the marker is in no table', async () => {
    const { id } = await plainDraftWithHistory()
    const before = await history(id)
    expect((await draftState(id)).draft.title).toMatch(SEALED_RE) // written sealed by the server
    for (const marker of [MARK, MARK_HE]) expect(await allTables()).not.toContain(marker)

    expect((await swapDraft(id, true, key)).locked).toBe(true)
    const draft = await swapDraft(id, false, key)
    expect(draft.locked).toBe(false)
    expect(draft.title).toBe(`${MARK_HE} new title`)
    expect(plainOf(await history(id))).toEqual(plainOf(before))

    const state = await draftState(id)
    expect(state.draft.title).toMatch(SEALED_RE)
    for (const post of state.draft.posts) expect(post.text).toMatch(SEALED_RE)
    for (const rev of state.revisions) if (rev.title !== null) expect(rev.title).toMatch(SEALED_RE)
    for (const row of state.versions) if (row.body) expect(row.body.text).toMatch(SEALED_RE)
    for (const marker of [MARK, MARK_HE]) expect(await allTables()).not.toContain(marker)
  })
})
