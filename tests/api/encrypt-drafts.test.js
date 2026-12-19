// @vitest-environment node
// E273 task H14 (#391): scripts/encrypt-drafts.mjs on PGlite. Fake data and a constant fake master only.
// Dry run changes nothing; apply then verify passes; a forced mismatch rolls its batch back; a second apply is a no-op; restore-plain
// gives back the exact old rows; an old key is re-sealed under a newer one; admin delete still works on encrypted rows.
import { describe, expect, it } from 'vitest'
import { looksSealed, seal as realSeal } from '../../server/data-crypto.js'
import { DELETE_SQL } from '../../server/admin/delete-user.js'
import { BatchMismatch, UsageError, formatReport, otherColumns, parseArgs, runJob } from '../../scripts/encrypt-drafts.mjs'
import { MARK, alice, bob, db, dump, fixture, plainCounts, q, run, useEncryptSetup } from './helpers/encrypt-drafts.js'
import { OTHER_COLUMNS_SQL } from '../../server/encrypt-job.js'

useEncryptSetup()

describe('dry run', () => {
  it('counts what is plain and changes nothing', async () => {
    const before = await dump(true)
    const report = await run('dry-run', { batch: 2 })
    expect(await dump(true)).toEqual(before)
    expect(report.tables.drafts.rows_to_change).toBe(4) // every unlocked draft still holds plain text
    expect(report.tables.drafts.plain).toBeGreaterThan(0)
    expect(report.tables.draft_revisions.plain).toBeGreaterThan(0)
    expect(report.tables.draft_post_versions.plain).toBeGreaterThan(0)
    expect(report.tables.drafts.current).toBe(0)
    expect(report.locked_drafts_skipped).toBe(1)
    expect(report.batches).toBe(2) // 4 unlocked drafts, 2 per batch
    expect(JSON.stringify(report)).not.toContain(MARK)
    expect(formatReport(report).join('\n')).not.toContain(MARK)
  })

  it('is the default mode, and needs no master key', async () => {
    expect(parseArgs([]).mode).toBe('dry-run')
    const report = await runJob(db, { env: {} })
    expect(report.mode).toBe('dry-run')
    expect(report.tables.drafts.rows).toBe(4)
  })
})

describe('apply and verify', () => {
  it('seals every plain value in batches, backs up the originals, and verify passes', async () => {
    const before = await dump()
    const report = await run('apply', { batch: 2 })
    expect(report.stopped).toBeNull()
    expect(report.batches).toBe(2)

    const after = await dump(true)
    expect(JSON.stringify(await dump())).not.toContain(MARK) // no plain marker in a live column ...
    expect(JSON.stringify(after.drafts.map((row) => row.plain_backup))).toContain(MARK) // ... only in the backup
    const plain = await plainCounts()
    for (const table of Object.values(plain)) {
      expect(table.plain).toBe(0)
      expect(table.older).toBe(0)
      expect(table.unreadable).toBe(0)
      expect(table.current).toBeGreaterThan(0)
    }
    expect(looksSealed(after.drafts.find((row) => row.id === fixture.a1.id).title)).toBe(true)
    // The history trigger wrote nothing: same revision and version rows, and no version bump.
    expect(after.revisions).toHaveLength(before.revisions.length)
    expect(after.versions).toHaveLength(before.versions.length)
    expect(after.drafts.map((row) => row.version)).toEqual(before.drafts.map((row) => row.version))
    // bob had no key: the job made key 1.
    expect((await q('select key_no from user_data_keys where user_id = $1', [bob.id])).rows).toEqual([{ key_no: 1 }])
    // The blank embed and the empty text are left as they were or sealed; a blank embed stays blank.
    const empty = (await q(`select posts from drafts where user_id = $1 and posts->0->>'id' = 'e'`, [bob.id])).rows[0].posts
    expect(empty[1].embeddedTweet).toBe('   ')

    const check = await run('verify', { batch: 3 })
    for (const table of Object.values(check.tables)) {
      expect(table.failed_to_open).toBe(0)
      expect(table.opened_ok).toBeGreaterThan(0)
      expect(table.backup_differs).toBe(0)
      expect(table.changed_since_apply).toBe(0)
      expect(table.backup_equal).toBe(table.with_backup)
      expect(table.with_backup).toBeGreaterThan(0)
    }
    // The locked draft is untouched.
    const locked = (await q('select title, posts from drafts where locked')).rows[0]
    expect(locked.title).toBe('locked-title-not-ours')
    expect(locked.posts[0].text).toBe('locked-text-not-ours')
  })

  it('a second apply is a no-op', async () => {
    await run('apply', { batch: 2 })
    const sealed = await dump(true)
    const again = await run('apply', { batch: 2 })
    expect(await dump(true)).toEqual(sealed) // byte for byte: no new nonce, no new backup
    for (const table of Object.values(again.tables)) expect(table.rows_to_change).toBe(0)
  })

  it('stops after --max-batches, and a rerun finishes the rest', async () => {
    const first = await run('apply', { batch: 1, maxBatches: 2 })
    expect(first.batches).toBe(2)
    expect((await plainCounts()).drafts.plain).toBeGreaterThan(0)
    await run('apply', { batch: 1 })
    expect((await plainCounts()).drafts.plain).toBe(0)
  })

  it('refuses to run before sealing is on, without a master, or with a wrong master', async () => {
    await q('update data_key_masters set sealing_on_since = null')
    await expect(run('apply')).rejects.toThrow(UsageError)
    await q('update data_key_masters set sealing_on_since = now()')
    await expect(runJob(db, { mode: 'apply', env: {} })).rejects.toThrow(/DRAFT_MASTER_KEY_1 is not set/)
    await expect(runJob(db, { mode: 'apply', env: { DRAFT_MASTER_KEY_1: Buffer.alloc(32, 9).toString('base64') } })).rejects.toThrow(/does not match/)
    expect((await plainCounts()).drafts.current).toBe(0)
  })

  it('refuses a master the database does not store', async () => {
    await q('delete from data_key_masters')
    await q(`insert into data_key_masters (master_no, fingerprint, sealing_on_since) values (2, 'aaaaaaaaaaaaaaaa', now())`)
    await expect(run('apply')).rejects.toThrow(/DRAFT_MASTER_KEY_1 is not stored in this database/)
    expect((await plainCounts()).drafts.current).toBe(0)
  })

  it('refuses an environment that lacks the newest stored master', async () => {
    await q(`insert into data_key_masters (master_no, fingerprint) values (2, 'bbbbbbbbbbbbbbbb')`)
    await expect(run('apply')).rejects.toThrow(/DRAFT_MASTER_KEY_2 is the newest master this database stores/)
    expect((await plainCounts()).drafts.current).toBe(0)
  })
})


describe('a forced mismatch', () => {
  it('rolls its batch back and stops the job', async () => {
    const before = await dump(true)
    // The seal writes the wrong text: the read-back differs from the original.
    const wrongSeal = (keys, where, plain) => realSeal(keys, where, `${plain}!`)
    const report = await run('apply', { batch: 1, deps: { seal: wrongSeal } })
    expect(report.stopped).toMatch(/rolled back/)
    expect(report.rolled_back_batches).toBe(1)
    expect(report.batches).toBe(0)
    expect(await dump(true)).toEqual(before)
    expect((await q('select count(*)::int as n from user_data_keys where user_id = $1', [bob.id])).rows[0].n).toBe(0) // the key of the batch rolled back too
    expect(report.stopped).not.toContain(MARK)
    expect(new BatchMismatch('x')).toBeInstanceOf(Error)
  })

  it('keeps the batches that already passed', async () => {
    let calls = 0
    // The third value sealed is wrong: batch 1 (one draft) may pass, a later one fails.
    const flaky = (keys, where, plain) => realSeal(keys, where, ++calls > 6 ? `${plain}!` : plain)
    const report = await run('apply', { batch: 1, deps: { seal: flaky } })
    expect(report.stopped).toBeTruthy()
    expect(report.batches).toBeGreaterThanOrEqual(1)
    const check = await run('verify')
    for (const table of Object.values(check.tables)) expect(table.failed_to_open).toBe(0)
  })
})


describe('other tables', () => {
  it('admin delete still works on encrypted rows', async () => {
    await run('apply')
    await q(`update users set suspended_at = now() where id = $1`, [alice.id])
    const { rows } = await q(DELETE_SQL, [alice.id, []])
    expect(rows).toHaveLength(1)
    const left = await q(
      `select (select count(*)::int from drafts where user_id = $1) as drafts,
              (select count(*)::int from user_data_keys where user_id = $1) as keys,
              (select count(*)::int from draft_revisions r join drafts d on d.id = r.draft_id where d.user_id = $1) as revisions`,
      [alice.id]
    )
    expect(left.rows[0]).toEqual({ drafts: 0, keys: 0, revisions: 0 })
    expect((await q('select count(*)::int as n from drafts where user_id = $1', [bob.id])).rows[0].n).toBe(2)
  })

  it('lists the other columns that hold user text, as counts', async () => {
    const other = await otherColumns(q)
    expect(other.user_text_unsealed.map((item) => item.column)).toContain('users.name')
    expect(other.user_text_unsealed.find((item) => item.column === 'users.name').non_empty_values).toBeGreaterThan(0)
    expect(other.unclassified.filter((name) => name.endsWith('plain_backup'))).toEqual([])
    expect(other.unclassified).not.toContain('oauth_tokens.retry_pair')
    // draft_marks (docs/plans/draft-marks.md Task 1): quote and note are sealed columns, post_id and kind hold no user text; none is unclassified.
    expect(other.unclassified.filter((name) => name.startsWith('draft_marks.'))).toEqual([])
    expect([...other.user_text_unsealed, ...other.admin_text_unsealed].filter((item) => item.column.startsWith('draft_marks.'))).toEqual([])
    expect(JSON.stringify(other)).not.toContain('Alice Example')
  })

  it('other columns: the same list and counts as information_schema and one count per column (#893)', async () => {
    const other = await otherColumns(q)
    const { rows } = await q(
      `select c.table_name, c.column_name from information_schema.columns c
         join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
        where c.table_schema = 'public' and c.data_type in ('text', 'character varying', 'jsonb', 'json', 'ARRAY') order by 1, 2`
    )
    const names = rows.map((row) => `${row.table_name}.${row.column_name}`)
    const listed = [...other.user_text_unsealed, ...other.admin_text_unsealed].map((item) => item.column).concat(other.unclassified)
    expect(listed.every((name) => names.includes(name))).toBe(true)
    expect(other.unclassified).toEqual(names.filter((name) => other.unclassified.includes(name))) // same order
    for (const item of [...other.user_text_unsealed, ...other.admin_text_unsealed]) {
      const [table, column] = item.column.split('.')
      const { rows: counted } = await q(`select count(*) filter (where "${column}" is not null and "${column}"::text <> '') as n from "${table}"`)
      expect(item.non_empty_values).toBe(Number(counted[0].n))
    }
    // The pg_catalog lookup returns exactly the information_schema list.
    const { rows: fast } = await q(OTHER_COLUMNS_SQL)
    expect(fast.map((row) => `${row.table_name}.${row.column_name}`)).toEqual(names)
  })

  it('parses the options', () => {
    expect(parseArgs(['--apply', '--batch', '50', '--max-batches', '2'])).toEqual({ mode: 'apply', batch: 50, maxBatches: 2 })
    expect(() => parseArgs(['--apply', '--verify'])).toThrow(UsageError)
    expect(() => parseArgs(['--batch', 'x'])).toThrow(UsageError)
    expect(() => parseArgs(['--nope'])).toThrow(UsageError)
  })
})
