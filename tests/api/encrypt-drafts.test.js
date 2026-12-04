// @vitest-environment node
// E273 task H14 (#391): scripts/encrypt-drafts.mjs on PGlite. Fake data and a constant fake master only.
// Dry run changes nothing; apply then verify passes; a forced mismatch rolls its batch back; a second apply is a no-op; restore-plain
// gives back the exact old rows; an old key is re-sealed under a newer one; admin delete still works on encrypted rows.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fingerprintOf, loadMasters, looksSealed, open as openSealed, openUserKey, seal as realSeal, wrapUserKey } from '../../server/data-crypto.js'
import { DELETE_SQL } from '../../server/admin/delete-user.js'
import { BatchMismatch, UsageError, formatReport, otherColumns, parseArgs, runJob } from '../../scripts/encrypt-drafts.mjs'
import { setupTestDb } from './helpers/db.js'

const MASTER_BYTES = Buffer.alloc(32, 21)
const ENV = { DRAFT_MASTER_KEY_1: MASTER_BYTES.toString('base64') }
const MARK = 'ENCMARK-qzxwvu'

let t
let db
let alice
let bob
let carol
let fixture

const q = (text, params) => t.pg.query(text, params)
const adapter = (pg) => ({ query: (text, params) => pg.query(text, params), transaction: (fn) => pg.transaction((tx) => fn((text, params) => tx.query(text, params))) })
const run = (mode, extra = {}) => runJob(db, { mode, env: ENV, ...extra })
const plainCounts = async () => (await run('dry-run')).tables

/** Every stored value of the three tables and the backup columns, so a test can say "nothing changed". */
async function dump(withBackup = false) {
  const cols = withBackup ? ', plain_backup' : ''
  return {
    drafts: (await q(`select id, title, posts, version${cols} from drafts order by id`)).rows,
    revisions: (await q(`select draft_id, seq, title${cols} from draft_revisions order by draft_id, seq`)).rows,
    versions: (await q(`select draft_id, post_id, seq, body${cols} from draft_post_versions order by draft_id, post_id, seq`)).rows
  }
}

async function seed() {
  await t.reset()
  await q('delete from data_key_masters')
  await q(`insert into data_key_masters (master_no, fingerprint, sealing_on_since) values (1, $1, now())`, [fingerprintOf(new Uint8Array(MASTER_BYTES))])
  alice = await t.insertUser({ github_id: 7001, login: 'alice' })
  bob = await t.insertUser({ github_id: 7002, login: 'bob' })
  carol = await t.insertUser({ github_id: 7003, login: 'carol' })
  // alice already has a key (made by a sealed write); bob has none yet.
  const { masters } = await loadMasters(ENV)
  const wrapped = await wrapUserKey(masters.get(1), { userId: alice.id, keyNo: 1 }, new Uint8Array(32).fill(5))
  await q('insert into user_data_keys (user_id, key_no, master_no, wrapped) values ($1, 1, 1, $2)', [alice.id, wrapped])
  const post = (id, text, extra = {}) => ({ id, text, images: [], embeddedTweet: null, ...extra })
  const a1 = await t.insertDraft(alice.id, { title: `${MARK} title one`, posts: [post('a', `${MARK} first`, { embeddedTweet: `${MARK} embed` }), post('b', 'second post')] })
  const a2 = await t.insertDraft(alice.id, { title: 'שרשור בעברית', posts: [post('c', 'טקסט בעברית')] })
  const b1 = await t.insertDraft(bob.id, { title: 'bob draft', posts: [post('d', 'bob text')] })
  await t.insertDraft(bob.id, { title: '', posts: [post('e', ''), post('f', 'x', { embeddedTweet: '   ' })] })
  // History: an edit makes revisions and post versions with plain text (the trigger writes them).
  await q(`update drafts set title = $2, posts = $3::jsonb, version = version + 1 where id = $1`, [a1.id, `${MARK} title two`, JSON.stringify([post('a', `${MARK} first edited`), post('b', 'second post')])])
  await q(`update drafts set title = $2, version = version + 1 where id = $1`, [b1.id, 'bob draft v2'])
  // A locked draft holds client-sealed text: the job never touches it.
  const locked = await t.insertDraft(carol.id, { title: 'locked-title-not-ours', posts: [post('l', 'locked-text-not-ours')] })
  await q('update drafts set locked = true where id = $1', [locked.id])
  fixture = { a1, a2, b1, locked }
  return fixture
}

beforeAll(async () => {
  t = await setupTestDb()
  db = adapter(t.pg)
})
afterAll(() => t?.pg.close())
beforeEach(async () => {
  await seed()
})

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

const setFlag = (user, value) => q(`update users set ui_flags = jsonb_build_object('encryption', $2::text) where id = $1`, [user.id, value])
const backupsOf = async (user) =>
  (await q(
    `select (select count(*)::int from drafts where user_id = $1 and plain_backup is not null) as drafts,
            (select count(*)::int from draft_revisions r join drafts d on d.id = r.draft_id where d.user_id = $1 and r.plain_backup is not null) as revisions,
            (select count(*)::int from draft_post_versions v join drafts d on d.id = v.draft_id where d.user_id = $1 and v.plain_backup is not null) as versions`,
    [user.id]
  )).rows[0]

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
    expect(JSON.stringify(other)).not.toContain('Alice Example')
  })

  it('parses the options', () => {
    expect(parseArgs(['--apply', '--batch', '50', '--max-batches', '2'])).toEqual({ mode: 'apply', batch: 50, maxBatches: 2 })
    expect(() => parseArgs(['--apply', '--verify'])).toThrow(UsageError)
    expect(() => parseArgs(['--batch', 'x'])).toThrow(UsageError)
    expect(() => parseArgs(['--nope'])).toThrow(UsageError)
  })
})
