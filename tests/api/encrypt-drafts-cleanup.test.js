// @vitest-environment node
// E273 task H14 (#391), part 3 of 3 (#768): the locked-draft backup cleanup hardening of #765, split out so each file stays under the 5 s limit.
// The setup is in helpers/encrypt-drafts.js. Fake data and a constant fake master only.
import { describe, expect, it } from 'vitest'
import { runJob } from '../../scripts/encrypt-drafts.mjs'
import { ENV, db, alice, backupsOf, fixture, q, run, setFlag, useEncryptSetup } from './helpers/encrypt-drafts.js'

useEncryptSetup()

describe('locked-draft backup cleanup hardening (#765)', () => {
  const lockedYes = async () => {
    await run('apply')
    await q('update drafts set locked = true')
    await setFlag(alice, 'yes')
  }

  it('stops when a batch clears 0 rows (a planted gap does not loop forever)', async () => {
    await lockedYes()
    await q('update drafts set plain_backup = null where user_id = $1', [alice.id])
    await q('update draft_revisions set plain_backup = null where draft_id in (select id from drafts where user_id = $1)', [alice.id])
    await q('update draft_post_versions set plain_backup = null where draft_id in (select id from drafts where user_id = $1)', [alice.id])
    // The select keeps naming a draft whose backups are already gone: no update ever clears a row.
    let selects = 0
    const gap = {
      ...db,
      query: async (text, params) => {
        if (/^\s*select d\.id from drafts d where d\.locked/.test(text)) {
          selects++
          if (selects > 5) throw new Error('the cleanup did not stop')
          return { rows: [{ id: fixture.a1.id }] }
        }
        return db.query(text, params)
      }
    }
    const report = await runJob(gap, { mode: 'apply', env: ENV })
    expect(selects).toBe(1)
    expect(report.batches).toBe(1)
    expect(report.tables.drafts.backups_cleared).toBe(0)
  })

  it('a switch back to shadow after the select keeps the backups', async () => {
    await lockedYes()
    const before = await backupsOf(alice)
    expect(before.drafts).toBe(2)
    let flipped = false
    const flip = {
      ...db,
      query: async (text, params) => {
        const result = await db.query(text, params)
        if (!flipped && /^\s*select d\.id from drafts d where d\.locked/.test(text)) {
          flipped = true
          await setFlag(alice, 'shadow')
        }
        return result
      }
    }
    const report = await runJob(flip, { mode: 'apply', env: ENV })
    expect(flipped).toBe(true)
    expect(report.tables.drafts.backups_cleared).toBe(0)
    expect(await backupsOf(alice)).toEqual(before)
  })

  it('dry run reports how many locked-draft backups an apply would clear, and clears none', async () => {
    await lockedYes()
    const before = await backupsOf(alice)
    const dry = await run('dry-run')
    expect(dry.locked_backups_to_clear).toEqual({ drafts: before.drafts, draft_revisions: before.revisions, draft_post_versions: before.versions })
    expect(dry.locked_backups_to_clear.drafts).toBe(2)
    expect(await backupsOf(alice)).toEqual(before)
    const applied = await run('apply')
    expect(applied.tables.drafts.backups_cleared).toBe(dry.locked_backups_to_clear.drafts)
    expect(applied.tables.draft_revisions.backups_cleared).toBe(dry.locked_backups_to_clear.draft_revisions)
    expect(applied.tables.draft_post_versions.backups_cleared).toBe(dry.locked_backups_to_clear.draft_post_versions)
  })

  it('dry run honours --batch and --max-batches, and reports the full count too', async () => {
    await lockedYes()
    const full = await run('dry-run')
    expect(full.locked_backups_total).toBeUndefined()
    const limited = await run('dry-run', { batch: 1, maxBatches: 1 })
    expect(limited.locked_backups_to_clear.drafts).toBe(1)
    expect(limited.locked_backups_total).toEqual(full.locked_backups_to_clear)
    const applied = await run('apply', { batch: 1, maxBatches: 1 })
    expect(applied.tables.drafts.backups_cleared).toBe(limited.locked_backups_to_clear.drafts)
    expect(applied.tables.draft_revisions.backups_cleared).toBe(limited.locked_backups_to_clear.draft_revisions)
    expect(applied.tables.draft_post_versions.backups_cleared).toBe(limited.locked_backups_to_clear.draft_post_versions)
  })
})
