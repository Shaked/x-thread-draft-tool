// @vitest-environment node
// E273 task H14 (#391), part 2 of 2: the encryption flag of an account, restore-plain and re-sealing under a newer key.
// The setup is in helpers/encrypt-drafts.js. Fake data and a constant fake master only.
import { describe, expect, it } from 'vitest'
import { fingerprintOf, loadMasters, looksSealed, open as openSealed, openUserKey, seal as realSeal, wrapUserKey } from '../../server/data-crypto.js'
import { runJob } from '../../scripts/encrypt-drafts.mjs'
import { MARK, ENV, db, alice, bob, backupsOf, dump, fixture, plainCounts, q, run, setFlag, useEncryptSetup } from './helpers/encrypt-drafts.js'

useEncryptSetup()

describe('the encryption flag of an account', () => {
  it('no: the job skips the account, counts its rows, and seals the others', async () => {
    await setFlag(bob, 'no')
    const dry = await run('dry-run')
    expect(dry.tables.drafts.skipped_rows).toBe(2)
    expect(dry.tables.draft_post_versions.skipped_rows).toBeGreaterThan(0)
    const bobBefore = (await q('select title, posts from drafts where user_id = $1 order by id', [bob.id])).rows
    const report = await run('apply')
    expect(report.stopped).toBeNull()
    expect((await q('select title, posts from drafts where user_id = $1 order by id', [bob.id])).rows).toEqual(bobBefore)
    expect(await backupsOf(bob)).toEqual({ drafts: 0, revisions: 0, versions: 0 })
    expect((await q('select count(*)::int as n from user_data_keys where user_id = $1', [bob.id])).rows[0].n).toBe(0)
    expect(looksSealed((await q('select title from drafts where id = $1', [fixture.a1.id])).rows[0].title)).toBe(true)
    // Back to the default: the next run seals it.
    await q(`update users set ui_flags = '{}'::jsonb where id = $1`, [bob.id])
    await run('apply')
    expect(looksSealed((await q('select title from drafts where id = $1', [fixture.b1.id])).rows[0].title)).toBe(true)
    expect((await backupsOf(bob)).drafts).toBe(2)
  })

  it('shadow (the default): the plain copy stays, and every run checks the sealed value opens to it', async () => {
    const report = await run('apply')
    expect(report.tables.drafts.skipped_rows).toBe(0)
    expect((await backupsOf(alice)).drafts).toBe(2)
    // The next run checks each backup against its sealed value.
    const again = await run('apply')
    expect(again.tables.drafts.backup_equal).toBe(4)
    expect(again.tables.drafts.backup_differs).toBe(0)
    expect(again.stopped).toBeNull()
    // A backup that no longer matches is counted, never shown, and the job stops.
    await q(`update drafts set plain_backup = jsonb_set(plain_backup, '{title}', '"tampered-text"') where id = $1`, [fixture.a1.id])
    const bad = await run('apply')
    expect(bad.tables.drafts.backup_differs).toBe(1)
    expect(bad.stopped).toMatch(/does not open to its plain backup/)
    expect(JSON.stringify(bad)).not.toContain('tampered-text')
    expect((await run('verify')).tables.drafts.backup_differs).toBe(1)
    expect((await backupsOf(alice)).drafts).toBe(2) // nothing was deleted
  })

  it('yes: the account is sealed and keeps no plain copy; other accounts keep theirs', async () => {
    await setFlag(alice, 'yes')
    const report = await run('apply', { batch: 2 })
    expect(report.stopped).toBeNull()
    expect(await backupsOf(alice)).toEqual({ drafts: 0, revisions: 0, versions: 0 })
    expect((await backupsOf(bob)).drafts).toBe(2)
    const all = JSON.stringify([
      (await q('select title, posts from drafts where user_id = $1', [alice.id])).rows,
      (await q('select r.title from draft_revisions r join drafts d on d.id = r.draft_id where d.user_id = $1', [alice.id])).rows,
      (await q('select v.body from draft_post_versions v join drafts d on d.id = v.draft_id where d.user_id = $1', [alice.id])).rows
    ])
    expect(all).not.toContain(MARK)
    for (const table of Object.values((await run('verify')).tables)) expect(table.failed_to_open).toBe(0)
    expect((await plainCounts()).drafts.plain).toBe(0)
  })

  it('yes after shadow: the next run checks, then deletes the plain copy', async () => {
    await run('apply')
    expect((await backupsOf(alice)).drafts).toBe(2)
    await setFlag(alice, 'yes')
    const report = await run('apply')
    expect(report.tables.drafts.backup_equal).toBeGreaterThan(0)
    expect(report.tables.drafts.backups_cleared).toBe(2)
    expect(report.tables.draft_revisions.backups_cleared).toBeGreaterThan(0)
    expect(report.tables.draft_post_versions.backups_cleared).toBeGreaterThan(0)
    expect(await backupsOf(alice)).toEqual({ drafts: 0, revisions: 0, versions: 0 })
    expect((await backupsOf(bob)).drafts).toBe(2)
    // Nothing of alice's is restorable any more, and nothing was changed by the attempt.
    const sealed = await dump()
    const restored = await run('restore-plain')
    expect(restored.tables.drafts.restored).toBe(2) // bob's only
    expect((await q('select title from drafts where id = $1', [fixture.a1.id])).rows[0].title).toBe(sealed.drafts.find((row) => row.id === fixture.a1.id).title)
  })

  it('yes: the backup of a draft locked while the account was shadow is deleted too, and its text is not touched', async () => {
    await run('apply')
    await q('update drafts set locked = true where id = $1', [fixture.a1.id])
    const lockedState = async () => ({
      draft: (await q('select title, posts, version, updated_at from drafts where id = $1', [fixture.a1.id])).rows[0],
      revisions: (await q('select seq, title from draft_revisions where draft_id = $1 order by seq', [fixture.a1.id])).rows,
      versions: (await q('select post_id, seq, body from draft_post_versions where draft_id = $1 order by post_id, seq', [fixture.a1.id])).rows
    })
    const lockedBefore = await lockedState()
    const count = async (id) => (await q(`select (select count(*)::int from drafts where id = $1 and plain_backup is not null) +
        (select count(*)::int from draft_revisions where draft_id = $1 and plain_backup is not null) +
        (select count(*)::int from draft_post_versions where draft_id = $1 and plain_backup is not null) as n`, [id])).rows[0].n
    expect(await count(fixture.a1.id)).toBeGreaterThan(0)
    // Another account that stays shadow keeps its backups, locked or not.
    await q('update drafts set locked = true where id = $1', [fixture.b1.id])
    await setFlag(alice, 'yes')
    const report = await run('apply')
    expect(report.stopped).toBeNull()
    expect(await count(fixture.a1.id)).toBe(0)
    expect(await count(fixture.a2.id)).toBe(0)
    expect(await count(fixture.b1.id)).toBeGreaterThan(0)
    expect(await lockedState()).toEqual(lockedBefore) // title, posts, history and version: byte for byte
    expect(report.tables.drafts.backups_cleared).toBeGreaterThan(0)
  })

  it('yes: the locked-draft cleanup respects --batch and --max-batches', async () => {
    await run('apply')
    await q('update drafts set locked = true') // every draft locked: only the cleanup pass has work; alice has two with backups
    await setFlag(alice, 'yes')
    const left = async () => (await q(`select count(*)::int as n from drafts where user_id = $1 and plain_backup is not null`, [alice.id])).rows[0].n
    expect(await left()).toBe(2)
    const first = await run('apply', { batch: 1, maxBatches: 1 })
    expect(first.batches).toBe(1)
    expect(await left()).toBe(1) // one draft's copies, not all of them
    const second = await run('apply', { batch: 1 })
    expect(second.batches).toBe(1)
    expect(await left()).toBe(0)
    expect((await run('apply')).batches).toBe(0) // nothing left: a no-op
  })

  it('yes: a backup that does not open to its sealed value is kept and counted', async () => {
    await run('apply')
    await q(`update drafts set plain_backup = jsonb_set(plain_backup, '{title}', '"tampered-text"') where id = $1`, [fixture.a1.id])
    await setFlag(alice, 'yes')
    const report = await run('apply')
    expect(report.tables.drafts.backup_differs).toBe(1)
    expect(report.stopped).toBeTruthy()
    expect((await backupsOf(alice)).drafts).toBe(1) // the draft with the bad backup keeps it; the other one is cleared
    expect(JSON.stringify(report)).not.toContain('tampered-text')
  })
})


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

describe('restore-plain', () => {
  it('gives back the exact old rows', async () => {
    const before = await dump()
    await run('apply', { batch: 2 })
    expect(await dump()).not.toEqual(before)
    const restored = await run('restore-plain', { batch: 3 })
    expect(await dump()).toEqual(before)
    for (const table of Object.values(restored.tables)) {
      expect(table.restored).toBe(table.with_backup)
      expect(table.changed_since_apply).toBe(0)
    }
    expect(JSON.stringify(restored)).not.toContain(MARK)
    // The backup stays; a second restore does nothing; apply works again on the restored rows.
    expect((await run('restore-plain')).tables.drafts.restored).toBe(0)
    const again = await run('apply', { batch: 2 })
    expect(again.stopped).toBeNull()
    expect((await plainCounts()).drafts.plain).toBe(0)
    expect((await run('verify')).tables.drafts.backup_equal).toBeGreaterThan(0)
  })

  it('an edit after the apply stays out of restore even when a key rotation re-seals the row', async () => {
    await run('apply')
    const id = fixture.a1.id
    const { masters } = await loadMasters(ENV)
    // The edit: a new sealed title from the app, then a newer key for the owner.
    const { rows: keyRows } = await q('select key_no, master_no, wrapped from user_data_keys where user_id = $1', [alice.id])
    const keys = await openUserKey(masters, { ...keyRows[0], userId: alice.id })
    const edited = await realSeal(keys, { userId: alice.id, draftId: id, postId: '', field: 'title' }, 'edited after apply')
    await q(`update drafts set title = $2, version = version + 1 where id = $1`, [id, edited])
    const wrapped = await wrapUserKey(masters.get(1), { userId: alice.id, keyNo: 2 }, new Uint8Array(32).fill(6))
    await q('insert into user_data_keys (user_id, key_no, master_no, wrapped) values ($1, 2, 1, $2)', [alice.id, wrapped])
    await run('apply')
    const restored = await run('restore-plain')
    expect(restored.tables.drafts.changed_since_apply).toBeGreaterThanOrEqual(1)
    const now = (await q('select title from drafts where id = $1', [id])).rows[0].title
    expect(looksSealed(now)).toBe(true) // the edit was not replaced by the old plain title
    const keys2 = await openUserKey(masters, { userId: alice.id, key_no: 2, master_no: 1, wrapped })
    expect(await openSealed(keys2, { userId: alice.id, draftId: id, postId: '', field: 'title' }, now)).toBe('edited after apply')
  })

  it('does not undo an edit made after the apply, and counts it', async () => {
    const { a1 } = await q('select id from drafts where title like $1', [`${MARK}%`]).then((r) => ({ a1: r.rows[0] }))
    await run('apply')
    await q(`update drafts set title = 'edited after', version = version + 1 where id = $1`, [a1.id])
    const restored = await run('restore-plain')
    expect(restored.tables.drafts.changed_since_apply).toBe(1)
    expect((await q('select title from drafts where id = $1', [a1.id])).rows[0].title).toBe('edited after')
  })
})

describe('a key whose master is not here', () => {
  it('counts its values as unreadable, not as current', async () => {
    await run('apply')
    const masterTwo = Buffer.alloc(32, 22)
    await q('insert into data_key_masters (master_no, fingerprint) values (2, $1)', [fingerprintOf(new Uint8Array(masterTwo))])
    const only2 = { DRAFT_MASTER_KEY_2: masterTwo.toString('base64') }
    const report = await runJob(db, { mode: 'apply', env: only2 })
    expect(report.tables.drafts.current).toBe(0)
    expect(report.tables.drafts.unreadable).toBeGreaterThan(0)
    expect(report.tables.draft_revisions.unreadable).toBeGreaterThan(0)
    const check = await runJob(db, { mode: 'verify', env: only2 })
    expect(check.tables.drafts.unreadable).toBe(check.tables.drafts.failed_to_open)
    expect(check.tables.drafts.current).toBe(0)
  })
})

describe('re-sealing under a newer key', () => {
  it('seals old-key values with the current key and keeps them readable', async () => {
    await run('apply')
    const { masters } = await loadMasters(ENV)
    const wrapped = await wrapUserKey(masters.get(1), { userId: alice.id, keyNo: 2 }, new Uint8Array(32).fill(6))
    await q('insert into user_data_keys (user_id, key_no, master_no, wrapped) values ($1, 2, 1, $2)', [alice.id, wrapped])
    const before = (await plainCounts()).drafts
    expect(before.older).toBeGreaterThan(0)

    const report = await run('apply', { batch: 2 })
    expect(report.stopped).toBeNull()
    const after = (await plainCounts()).drafts
    expect(after.older).toBe(0)
    expect(after.plain).toBe(0)
    expect(after.current).toBeGreaterThan(0)
    const check = await run('verify')
    for (const table of Object.values(check.tables)) {
      expect(table.failed_to_open).toBe(0)
      expect(table.backup_differs).toBe(0)
      expect(table.changed_since_apply).toBe(0)
    }
    // The value opens with key 2 and the text is the original.
    const keys = await openUserKey(masters, { userId: alice.id, key_no: 2, master_no: 1, wrapped })
    const row = (await q(`select id, title from drafts where user_id = $1 and title like 'xenc1:2:%' order by id limit 1`, [alice.id])).rows[0]
    expect(row).toBeTruthy()
    expect(typeof (await openSealed(keys, { userId: alice.id, draftId: row.id, postId: '', field: 'title' }, row.title))).toBe('string')
    // Rerun: nothing left to do.
    const again = await run('apply')
    for (const table of Object.values(again.tables)) expect(table.rows_to_change).toBe(0)
  })
})

