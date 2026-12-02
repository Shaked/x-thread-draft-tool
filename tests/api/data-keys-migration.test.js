// @vitest-environment node
// E273 task H13a1 (#677): migration 017 (tables, keep-unchanged SQL functions) and the read-only collision scan, on PGlite.
// Fake data only. One seeded beforeAll; the tests read the results.
import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { collisionScan } from '../../server/data-crypto.js'
import { setupTestDb } from './helpers/db.js'

let db
const R = {}
const sealedLike = (mac, payload = 'B') => `xenc1:1:${mac.padEnd(22, 'A')}:${payload.repeat(40)}`
const q = (text, params) => db.pg.query(text, params)

beforeAll(async () => {
  db = await setupTestDb()
  const alice = await db.insertUser({ github_id: 1, login: 'alice' })
  const bob = await db.insertUser({ github_id: 2, login: 'bob' })
  R.alice = alice
  await q(`insert into data_key_masters (master_no, fingerprint) values (1, '71afb2f9bedc6b3b')`)
  await q(`insert into user_data_keys (user_id, key_no, master_no, wrapped) values ($1, 1, 1, $2), ($3, 1, 1, $2)`, [alice.id, 'W'.repeat(80), bob.id])

  const old = [{ id: 'a', text: sealedLike('M1', 'X'), embeddedTweet: sealedLike('E1', 'X'), images: [] }, { id: 'b', text: 'plain old', images: [] }]
  const next = [
    { id: 'b', text: 'plain new', images: [] },
    { id: 'a', text: sealedLike('M1', 'Y'), embeddedTweet: sealedLike('E2', 'Y'), images: [] },
    { id: 'c', text: sealedLike('M1', 'Z'), images: [] }
  ]
  R.kept = (await q('select draft_keep_sealed_posts($1::jsonb, $2::jsonb) as v', [JSON.stringify(old), JSON.stringify(next)])).rows[0].v
  R.keptOld = old
  R.keptNext = next
  R.same = (await q('select draft_keep_sealed($1, $2) as v', [sealedLike('M1', 'X'), sealedLike('M1', 'Y')])).rows[0].v
  R.plain = (await q('select draft_keep_sealed($1, $2) as v', ['old', 'new'])).rows[0].v
  R.odd = (await q(`select draft_keep_sealed_posts('{}'::jsonb, '[1,{"id":"z"}]'::jsonb) as v, draft_keep_sealed_posts(null, '{"a":1}'::jsonb) as w`)).rows[0]

  R.empty = await collisionScan(q)
  const draft = await db.insertDraft(alice.id, { title: sealedLike('T'), posts: [{ id: 'p', text: sealedLike('P'), embeddedTweet: sealedLike('Q'), images: [] }] })
  await q('update drafts set title = $2, version = version + 1 where id = $1', [draft.id, 'T2'])
  await q('update drafts set title = $2, version = version + 1 where id = $1', [draft.id, sealedLike('T3')])
  R.found = await collisionScan(q)
})
afterAll(() => db?.pg.close())

describe('migration 017', () => {
  it('is additive and idempotent: running it twice changes nothing and fails nothing', async () => {
    const sql = await readFile(new URL('../../db/migrations/017_data_seal.sql', import.meta.url), 'utf8')
    await db.pg.exec(sql)
    expect((await q('select count(*)::int as n from user_data_keys')).rows[0].n).toBe(2)
    expect(sql).not.toMatch(/^\s*(drop|truncate|delete|update|alter)\b/im)
  })

  it('keeps the stored string of an unchanged field byte for byte, and takes new text otherwise', () => {
    const [b, a, c] = R.kept
    expect(R.kept).toHaveLength(3)
    expect(b.text).toBe('plain new')
    expect(a.text).toBe(R.keptOld[0].text) // same MAC: old string kept
    expect(a.embeddedTweet).toBe(R.keptNext[1].embeddedTweet) // other MAC: new string
    expect(c.text).toBe(R.keptNext[2].text) // new post
    expect(a.images).toEqual([])
    expect(R.same).toBe(sealedLike('M1', 'X'))
    expect(R.plain).toBe('new')
    expect(R.odd).toEqual({ v: [1, { id: 'z' }], w: { a: 1 } })
  })

  it('collision scan: 0 on an empty database; counts, never values, once look-alikes exist', () => {
    expect(R.empty).toEqual({ titles: 0, posts: 0, revision_titles: 0, post_versions: 0, total: 0 })
    expect(R.found.titles).toBe(1)
    expect(R.found.posts).toBe(1)
    expect(R.found.revision_titles).toBeGreaterThanOrEqual(1)
    expect(R.found.post_versions).toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(R.found)).not.toContain('xenc1')
  })

  it('the key rows go with the user', async () => {
    await q('delete from users where id = $1', [R.alice.id])
    expect((await q('select count(*)::int as n from user_data_keys')).rows[0].n).toBe(1)
  })
})
