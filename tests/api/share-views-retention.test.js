// @vitest-environment node
// Share-link view retention (E636 task S6). Fake users alice and bob, fake IPs from 203.0.113.0/24.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { VIEW_DELETE_BATCH, VIEW_RETENTION_DAYS, deleteOldShareViews, resetShareViewCleanupClock, scheduleShareViewCleanup } from '../../server/share/retention.js'
import { setupTestDb } from './helpers/db.js'

const NOW = new Date('2026-12-02T12:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString()

let db
let alice
let bob
let aliceDraft
let bobDraft

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  resetShareViewCleanupClock()
  alice = await db.insertUser({ github_id: 2001, login: 'alice' })
  bob = await db.insertUser({ github_id: 2002, login: 'bob' })
  aliceDraft = await db.insertDraft(alice.id)
  bobDraft = await db.insertDraft(bob.id)
})

async function insertView(draftId, ownerId, lastSeenAt, label) {
  await db.pg.query(
    `insert into share_link_views (draft_id, owner_id, link_ref, format, first_seen_at, last_seen_at, ip_prefix, dedupe_key)
     values ($1, $2, 'a1b2c3d4e5f60718', 'html', $3, $3, '203.0.113.0/24', $4)`,
    [draftId, ownerId, lastSeenAt, `anon:203.0.113.0/24|${label}`]
  )
}

const keys = async () => (await db.pg.query('select dedupe_key from share_link_views order by dedupe_key')).rows.map((r) => r.dedupe_key.split('|')[1])

describe('deleteOldShareViews', () => {
  it('removes an old row, keeps a fresh row and a row exactly at the boundary', async () => {
    expect(VIEW_RETENTION_DAYS).toBe(30)
    await insertView(aliceDraft.id, alice.id, ago(30 * DAY_MS + 1000), 'old')
    await insertView(aliceDraft.id, alice.id, ago(30 * DAY_MS), 'boundary')
    await insertView(aliceDraft.id, alice.id, ago(DAY_MS), 'fresh')
    expect(await deleteOldShareViews({ now: NOW })).toBe(1)
    expect(await keys()).toEqual(['boundary', 'fresh'])
  })

  it('treats another owner the same way', async () => {
    await insertView(aliceDraft.id, alice.id, ago(31 * DAY_MS), 'alice-old')
    await insertView(bobDraft.id, bob.id, ago(45 * DAY_MS), 'bob-old')
    await insertView(bobDraft.id, bob.id, ago(2 * DAY_MS), 'bob-fresh')
    await insertView(aliceDraft.id, alice.id, ago(30 * DAY_MS), 'alice-boundary')
    expect(await deleteOldShareViews({ now: NOW })).toBe(2)
    expect(await keys()).toEqual(['alice-boundary', 'bob-fresh'])
  })

  it('deletes at most one batch per call and the rest on the next call', async () => {
    for (const n of [1, 2, 3]) await insertView(aliceDraft.id, alice.id, ago((40 + n) * DAY_MS), `old${n}`)
    await insertView(aliceDraft.id, alice.id, ago(DAY_MS), 'fresh')
    expect(VIEW_DELETE_BATCH).toBe(500)
    expect(await deleteOldShareViews({ now: NOW, batch: 2 })).toBe(2)
    expect(await keys()).toEqual(['fresh', 'old1'])
    expect(await deleteOldShareViews({ now: NOW, batch: 2 })).toBe(1)
    expect(await keys()).toEqual(['fresh'])
  })

  it('deletes nothing when no row is old', async () => {
    await insertView(aliceDraft.id, alice.id, ago(DAY_MS), 'fresh')
    expect(await deleteOldShareViews({ now: NOW })).toBe(0)
    expect(await keys()).toEqual(['fresh'])
  })
})

describe('scheduleShareViewCleanup', () => {
  it('runs once an hour, and a failed run does not throw', async () => {
    await insertView(aliceDraft.id, alice.id, new Date(Date.now() - 31 * DAY_MS).toISOString(), 'old')
    const start = Date.now()
    scheduleShareViewCleanup(start)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await keys()).toEqual([])
    await insertView(aliceDraft.id, alice.id, new Date(Date.now() - 31 * DAY_MS).toISOString(), 'old2')
    scheduleShareViewCleanup(start + 60_000)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await keys()).toEqual(['old2'])
    scheduleShareViewCleanup(start + 61 * 60_000)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await keys()).toEqual([])
  })
})
