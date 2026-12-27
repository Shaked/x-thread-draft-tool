// @vitest-environment node
// docs/plans/draft-marks.md Task 1: migration 026_draft_marks.sql, on the migrated PGlite snapshot.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { setupTestDb } from './helpers/db.js'

const SQL = readFileSync('db/migrations/026_draft_marks.sql', 'utf8')
let db
let user
let draft

beforeAll(async () => {
  db = await setupTestDb()
  await db.reset()
  user = await db.insertUser({ github_id: 5001, login: 'marker' })
  draft = await db.insertDraft(user.id)
})

const insert = (overrides = {}) => {
  const row = { post_id: 'p1', kind: 'hebrew', start_at: 0, end_at: 5, quote: 'hello', note: '', ...overrides }
  return db.pg.query(
    'insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote, note) values ($1, $2, $3, $4, $5, $6, $7, $8) returning *',
    [draft.id, user.id, row.post_id, row.kind, row.start_at, row.end_at, row.quote, row.note]
  )
}

describe('026_draft_marks.sql', () => {
  it('runs twice without error (idempotent) and keeps the rows', async () => {
    await insert()
    await expect(db.pg.exec(SQL)).resolves.toBeDefined()
    await expect(db.pg.exec(SQL)).resolves.toBeDefined()
    expect((await db.pg.query('select count(*)::int as n from draft_marks')).rows[0].n).toBe(1)
  })

  it('has the columns of the plan, with a generated id and times', async () => {
    const { rows } = await db.pg.query("select column_name from information_schema.columns where table_name = 'draft_marks' order by column_name")
    // 031_mark_targets.sql adds target and options (docs/plans/mark-media.md 4.1).
    expect(rows.map((r) => r.column_name)).toEqual(['created_at', 'draft_id', 'end_at', 'id', 'kind', 'note', 'options', 'post_id', 'quote', 'start_at', 'target', 'updated_at', 'user_id'])
    const { rows: [mark] } = await insert({ kind: 'a-future-kind' })
    expect(mark.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(mark.note).toBe('')
    expect(mark.created_at).toBeTruthy()
  })

  it('checks the range: start at 0 or more, end after start, at most 1000 long', async () => {
    await expect(insert({ start_at: -1 })).rejects.toThrow()
    await expect(insert({ start_at: 5, end_at: 5 })).rejects.toThrow()
    await expect(insert({ start_at: 5, end_at: 3 })).rejects.toThrow()
    await expect(insert({ start_at: 0, end_at: 1001 })).rejects.toThrow()
    await expect(insert({ start_at: 10, end_at: 1010 })).resolves.toBeDefined()
  })

  it('goes with the draft and with the user (on delete cascade)', async () => {
    const other = await db.insertDraft(user.id)
    await db.pg.query('insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, $3, $4, 0, 1, $5)', [other.id, user.id, 'p1', 'note', 'x'])
    await db.pg.query('delete from drafts where id = $1', [other.id])
    expect((await db.pg.query('select count(*)::int as n from draft_marks where draft_id = $1', [other.id])).rows[0].n).toBe(0)
    await db.pg.query('delete from users where id = $1', [user.id])
    expect((await db.pg.query('select count(*)::int as n from draft_marks')).rows[0].n).toBe(0)
  })
})

describe('028_writing_rules.sql (#1053 Task 1)', () => {
  const RULES_SQL = readFileSync('db/migrations/028_writing_rules.sql', 'utf8')
  const count = async (table) => (await db.pg.query(`select count(*)::int as n from ${table}`)).rows[0].n
  const addRule = (userId, key = null) => db.pg.query("insert into writing_rules (user_id, default_key, body) values ($1, $2, '{}') returning *", [userId, key])
  const addVerdict = (draftId, userId, judge = 'jev') =>
    db.pg.query("insert into draft_rule_verdicts (draft_id, user_id, rule_ref, judge, rule_version, body) values ($1, $2, 'default:voice', $3, 1, '{}')", [draftId, userId, judge])

  it('runs twice without error, keeps the rows, holds one row per changed default and one answer per judge, and goes with the draft and the user', async () => {
    const owner = await db.insertUser({ github_id: 5002, login: 'ruler' })
    const other = await db.insertUser({ github_id: 5003, login: 'other' })
    const [one, two] = [await db.insertDraft(owner.id), await db.insertDraft(owner.id)]
    const { rows: [rule] } = await addRule(owner.id, 'voice')
    expect(rule).toMatchObject({ enabled: true, version: 1, position: 0, test_result: null })
    await expect(addRule(owner.id, 'voice')).rejects.toThrow()
    await addRule(other.id, 'voice')
    await addRule(owner.id)
    await addRule(owner.id) // a user's own rules have no key, so there can be many
    await addVerdict(one.id, owner.id)
    await expect(addVerdict(one.id, owner.id)).rejects.toThrow()
    await addVerdict(one.id, owner.id, 'mcp:claude')
    await addVerdict(two.id, owner.id)

    await db.pg.exec(RULES_SQL)
    await db.pg.exec(RULES_SQL)
    expect([await count('writing_rules'), await count('draft_rule_verdicts')]).toEqual([4, 3])

    await db.pg.query('delete from drafts where id = $1', [one.id])
    expect(await count('draft_rule_verdicts')).toBe(1)
    await db.pg.query('delete from users where id = $1', [owner.id])
    expect([await count('writing_rules'), await count('draft_rule_verdicts')]).toEqual([1, 0])
  })
})

describe('031_mark_targets.sql', () => {
  const TARGETS_SQL = readFileSync('db/migrations/031_mark_targets.sql', 'utf8')

  it('runs twice without error (idempotent), and reads an old row (no target given) as a mark on words with no options', async () => {
    const owner = await db.insertUser({ github_id: 5002, login: 'targets' })
    const on = await db.insertDraft(owner.id)
    await expect(db.pg.exec(TARGETS_SQL)).resolves.toBeDefined()
    await expect(db.pg.exec(TARGETS_SQL)).resolves.toBeDefined()
    const { rows: [old] } = await db.pg.query('insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, $3, $4, 0, 5, $5) returning target, options', [on.id, owner.id, 'p1', 'hebrew', 'hello'])
    expect(old).toEqual({ target: 'text', options: null })
  })
})
