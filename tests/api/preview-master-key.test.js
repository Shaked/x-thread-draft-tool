// @vitest-environment node
// #770: Preview has its own master key. Its database is a copy of Production, whose user keys are wrapped under a master
// Preview does not have. On Preview only, a write makes a fresh user key under the active master and seals; an old value
// reads as "could not be opened". In Production (VERCEL_ENV=production or unset) a missing master still fails closed (503).
// Fake data and constant fake masters only.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { route } from '../../server/router.js'
import { resetSealingGate, sealerFor } from '../../server/data-keys.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

const PRODUCTION_MASTER = Buffer.alloc(32, 7).toString('base64') // fake, constant
const PREVIEW_MASTER = Buffer.alloc(32, 9).toString('base64') // fake, constant

let db
let alice
let cookie

const call = (method, path, body) => route(apiRequest(`/api${path}`, { method, body, cookie }))
const keysOf = async (uid) => (await db.pg.query('select key_no, master_no from user_data_keys where user_id = $1 order by key_no', [uid])).rows
const titleOf = async (id) => (await db.pg.query('select title from drafts where id = $1', [id])).rows[0].title

/** A Production draft sealed under master 1, then the environment becomes `vercelEnv` with only master 2 (a fresh copy). */
async function copiedDraft(vercelEnv) {
  const made = await call('POST', '/drafts', { title: 'From production', posts: [{ id: 'a', text: 'old text', images: [], embeddedTweet: null }] })
  expect(made.status).toBe(201)
  const id = (await made.json()).draft.id
  expect(await titleOf(id)).toMatch(/^xenc1:1:/)
  delete process.env.DRAFT_MASTER_KEY_1
  process.env.DRAFT_MASTER_KEY_2 = PREVIEW_MASTER
  if (vercelEnv === undefined) delete process.env.VERCEL_ENV
  else process.env.VERCEL_ENV = vercelEnv
  resetSealingGate()
  return id
}

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  process.env.DRAFT_MASTER_KEY_1 = PRODUCTION_MASTER
  delete process.env.DRAFT_MASTER_KEY_2
  delete process.env.VERCEL_ENV
  resetSealingGate()
  await db.reset()
  await db.pg.query('delete from data_key_masters')
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  cookie = await db.cookieFor(alice)
})

afterEach(() => {
  delete process.env.DRAFT_MASTER_KEY_1
  delete process.env.DRAFT_MASTER_KEY_2
  delete process.env.VERCEL_ENV
  resetSealingGate()
  vi.restoreAllMocks()
})

describe('Preview with its own master (VERCEL_ENV=preview)', () => {
  it('a write makes a fresh user key under master 2 and seals; the old key row and value stay; the old value reads "could not be opened"', async () => {
    const oldId = await copiedDraft('preview')
    const oldTitle = await titleOf(oldId)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const made = await call('POST', '/drafts', { title: 'On preview', posts: [{ id: 'b', text: 'new text', images: [], embeddedTweet: null }] })
    expect(made.status).toBe(201)
    const newId = (await made.json()).draft.id
    expect(await titleOf(newId)).toMatch(/^xenc1:2:/)
    expect(await keysOf(alice.id)).toEqual([{ key_no: 1, master_no: 1 }, { key_no: 2, master_no: 2 }])

    const fresh = await call('GET', `/drafts/${newId}`)
    expect(fresh.status).toBe(200)
    expect((await fresh.json()).draft.title).toBe('On preview')
    const edited = await call('PATCH', `/drafts/${newId}/posts/b`, { text: 'edited' })
    expect(edited.status).toBe(200)

    const old = await call('GET', `/drafts/${oldId}`)
    expect(old.status).toBe(500)
    const text = await old.text()
    expect(text).toContain('This draft could not be opened')
    expect(text).not.toContain('xenc1:')

    // Nothing is deleted or rewritten: the old value, the old key and master 1's row stay as they were.
    expect(await titleOf(oldId)).toBe(oldTitle)
    const masters = (await db.pg.query('select master_no from data_key_masters order by master_no')).rows
    expect(masters).toEqual([{ master_no: 1 }, { master_no: 2 }])
  })

  it('two first writes at once: the one whose insert loses gets the new key 2, not the old key 1 (no 503)', async () => {
    await copiedDraft('preview')
    const [old] = (await db.pg.query('select key_no, master_no, wrapped from user_data_keys where user_id = $1', [alice.id])).rows
    // PGlite has one connection, so the race is played: the losing statement's snapshot sees only key 1 (the made CTE is
    // empty because the other write inserted key 2 first); then the other write's key 2 is committed.
    let raced = false
    const run = async (sql, params) => {
      if (raced || !sql.includes('with made as')) return db.pg.query(sql, params)
      raced = true
      const stale = sql.replace(/insert into user_data_keys[\s\S]*?returning key_no, master_no, wrapped/, 'select key_no, master_no, wrapped from user_data_keys where false and $2::int > 0 and $3::text <> \'\'')
      const seen = await db.pg.query(stale, params)
      await db.pg.query(sql, params) // the other write commits key 2 under master 2
      return seen
    }
    const keys = await sealerFor({ uid: alice.id, dataKeys: { active: old, cutover: true } }, run)
    expect(raced).toBe(true)
    expect(keys.keyNo).toBe(2)
    expect(await keysOf(alice.id)).toEqual([{ key_no: 1, master_no: 1 }, { key_no: 2, master_no: 2 }])
  })

  it('a user with no key row gets key 1 under master 2, as before', async () => {
    await copiedDraft('preview')
    const bob = await db.insertUser({ github_id: 2, login: 'bob' })
    const res = await route(apiRequest('/api/drafts', { method: 'POST', body: { title: 'Bob' }, cookie: await db.cookieFor(bob) }))
    expect(res.status).toBe(201)
    expect(await keysOf(bob.id)).toEqual([{ key_no: 1, master_no: 2 }])
  })
})

describe('Production is unchanged: a missing master fails closed', () => {
  for (const vercelEnv of ['production', undefined]) {
    it(`VERCEL_ENV=${vercelEnv ?? 'unset'}: writes and the old read answer 503, no key is made`, async () => {
      const oldId = await copiedDraft(vercelEnv)
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const made = await call('POST', '/drafts', { title: 'Must not seal' })
      expect(made.status).toBe(503)
      expect(await made.text()).toContain('Drafts are briefly unavailable')
      expect((await call('PATCH', `/drafts/${oldId}`, { title: 'Nope' })).status).toBe(503)
      expect((await call('GET', `/drafts/${oldId}`)).status).toBe(503)
      expect(await keysOf(alice.id)).toEqual([{ key_no: 1, master_no: 1 }])
      expect((await db.pg.query('select count(*)::int as n from drafts')).rows[0].n).toBe(1)
    })
  }
})
