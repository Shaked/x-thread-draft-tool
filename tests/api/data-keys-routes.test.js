// @vitest-environment node
// E273 task H13a2 (#677): reading sealed values in the routes, the 400 rules, the cutover and the gate. Writes stay plain.
// Fake data and constant fake keys only (never a real key). One seeded beforeAll; each test reads the results.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({ putBlob: vi.fn(), deleteBlobUrls: vi.fn(async () => {}), listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false })) }))

import { route } from '../../server/router.js'
import { PREVIOUS_POST } from '../../server/routes/drafts.js'
import { collisionScan, deriveKeys, fingerprintOf, loadMasters, seal, wrapUserKey } from '../../server/data-crypto.js'
import { dataKeysStatus } from '../../server/admin/data-keys-status.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { createApiToken, findUserByToken } from '../../server/tokens.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

const MASTER = Buffer.alloc(32, 3).toString('base64') // fake, constant
const USER_KEY = new Uint8Array(32).fill(5) // fake, constant
const LOOK_ALIKE = `xenc1:1:${'A'.repeat(22)}:${'B'.repeat(38)}`

let db
let alice
let bob
let cookie
let keys
const call = (method, path, body, who = cookie) => route(apiRequest(`/api${path}`, { method, body, cookie: who }))
const bodyOf = async (res) => ({ status: res.status, text: await res.clone().text(), json: await res.json().catch(() => null) })

async function giveKey(user, keyNo = 1) {
  process.env.DRAFT_MASTER_KEY_1 = MASTER
  const { masters } = await loadMasters()
  const wrapped = await wrapUserKey(masters.get(1), { userId: user.id, keyNo }, USER_KEY)
  await db.pg.query('insert into user_data_keys (user_id, key_no, master_no, wrapped) values ($1, $2, 1, $3)', [user.id, keyNo, wrapped])
  return deriveKeys(USER_KEY, keyNo)
}

/** A draft whose title and post fields are stored sealed (made by the test helper, as H13b will make them). */
async function sealedDraft(user, userKeys, { title = 'Sealed title', posts } = {}) {
  const draft = await db.insertDraft(user.id, { title: 'x', posts: [{ id: 'x', text: 'x', images: [], embeddedTweet: null }] })
  const where = (postId, field) => ({ userId: user.id, draftId: draft.id, postId, field })
  const list = posts ?? [
    { id: 'p1', text: 'First sealed post', images: [], embeddedTweet: 'https://x.test/status/1' },
    { id: 'p2', text: 'Second post, plain', images: [], embeddedTweet: null, plain: true }
  ]
  const stored = []
  for (const { plain, ...post } of list) {
    stored.push(plain ? post : { ...post, text: await seal(userKeys, where(post.id, 'text'), post.text), embeddedTweet: post.embeddedTweet === null ? null : await seal(userKeys, where(post.id, 'embeddedTweet'), post.embeddedTweet) })
  }
  await db.pg.query('update drafts set title = $2, posts = $3::jsonb where id = $1', [draft.id, await seal(userKeys, where('', 'title'), title), JSON.stringify(stored)])
  return draft
}

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  delete process.env.DRAFT_MASTER_KEY_1
  resetSealingGate()
  await db.reset()
  await db.pg.query('delete from data_key_masters')
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  bob = await db.insertUser({ github_id: 2, login: 'bob' })
  cookie = await db.cookieFor(alice)
  keys = null
})

describe('the auth statements carry the active wrapped user key', () => {
  it('a token, a cookie caller and no key: dataKeys is present, with the highest key_no', async () => {
    const { token } = await createApiToken(alice.id, { name: 't' })
    expect((await findUserByToken(token)).dataKeys).toEqual({ active: null, cutover: false })
    await giveKey(alice, 1)
    await giveKey(alice, 2)
    const found = await findUserByToken(token)
    expect(found.dataKeys.active.key_no).toBe(2)
    expect(found.dataKeys.active.wrapped).toMatch(/^[A-Za-z0-9_-]{60,}$/)
    await db.pg.query(`insert into data_key_masters (master_no, fingerprint, sealing_on_since) values (1, '71afb2f9bedc6b3b', now())`)
    expect((await findUserByToken(token)).dataKeys.cutover).toBe(true)
  })
})

describe('reading', () => {
  it('every existing value reads as plain when no user has a key, even a look-alike', async () => {
    const draft = await db.insertDraft(alice.id, { title: LOOK_ALIKE, posts: [{ id: 'p1', text: LOOK_ALIKE, images: [], embeddedTweet: null }] })
    const got = await bodyOf(await call('GET', `/drafts/${draft.id}`))
    expect(got.json.draft.title).toBe(LOOK_ALIKE)
    expect(got.json.draft.posts[0].text).toBe(LOOK_ALIKE)
  })

  it('sealed and plain values read as plain text on every owner read; the sealed string never leaves', async () => {
    keys = await giveKey(alice)
    const draft = await sealedDraft(alice, keys)
    const answers = [
      await bodyOf(await call('GET', `/drafts/${draft.id}`)),
      await bodyOf(await call('GET', '/drafts?published=false')),
      await bodyOf(await call('GET', `/drafts/${draft.id}/outline`)),
      await bodyOf(await call('GET', `/drafts/${draft.id}/export?format=text`)),
      await bodyOf(await call('GET', `/drafts/${draft.id}/export?format=json`)),
      await bodyOf(await call('PATCH', `/drafts/${draft.id}/posts/p2`, { text: 'Changed plain' })),
      await bodyOf(await call('POST', `/drafts/${draft.id}/duplicate`))
    ]
    for (const a of answers) {
      expect(a.status).toBeLessThan(300)
      expect(a.text).not.toContain('xenc1:')
    }
    expect(answers[0].json.draft.title).toBe('Sealed title')
    expect(answers[0].json.draft.posts.map((p) => p.text)).toEqual(['First sealed post', 'Second post, plain'])
    expect(answers[0].json.draft.posts[0].embeddedTweet).toBe('https://x.test/status/1')
    expect(answers[1].json.drafts[0].posts[0].text).toBe('First sealed post')
    expect(answers[2].text).toContain('First sealed')
    expect(answers[3].text).toContain('First sealed post')
    expect(answers[5].json.draft.posts.map((p) => p.text)).toEqual(['First sealed post', 'Changed plain'])
    expect(answers[6].json.draft.title).toBe('Sealed title (copy)')
  })

  it('a draft shared by link, and a revision read, open with the owner key', async () => {
    keys = await giveKey(alice)
    const draft = await sealedDraft(alice, keys)
    const made = await bodyOf(await call('POST', `/drafts/${draft.id}/share-tokens`, {}))
    const token = made.json.token
    const shared = await route(apiRequest(`/api/share/${token}.md`))
    const text = await shared.text()
    expect(text).toContain('First sealed post')
    expect(text).not.toContain('xenc1:')
    const seq = (await db.pg.query('select max(seq)::int as s from draft_revisions where draft_id = $1', [draft.id])).rows[0].s
    const rev = await bodyOf(await call('GET', `/drafts/${draft.id}/revisions/${seq}?against=current`))
    expect(rev.text.slice(0, 300)).toContain('First sealed')
    expect(rev.status).toBe(200)
    expect(rev.text).not.toContain('xenc1:')
  })

  it('an upper-case draft id still opens (the id in the associated data is the stored one), also in duplicate and revisions; publish opens inside its transaction', async () => {
    keys = await giveKey(alice)
    const draft = await sealedDraft(alice, keys)
    const upper = draft.id.toUpperCase()
    const got = await bodyOf(await call('GET', `/drafts/${upper}`))
    expect(got.json.draft.title).toBe('Sealed title')
    expect((await bodyOf(await call('POST', `/drafts/${upper}/duplicate`))).status).toBe(201)
    const seq = (await db.pg.query('select max(seq)::int as s from draft_revisions where draft_id = $1', [draft.id])).rows[0].s
    expect((await call('GET', `/drafts/${upper}/revisions/${seq}?against=current`)).status).toBe(200)
    const published = await bodyOf(await call('POST', `/drafts/${draft.id}/publish`))
    expect(published.status).toBe(200)
    expect(published.json.draft.posts[0].text).toBe('First sealed post')
  })

  it('only the keys a value needs are unwrapped: a damaged unrelated key does not block it (also on a share page)', async () => {
    keys = await giveKey(alice, 1)
    const draft = await sealedDraft(alice, keys)
    await db.pg.query(`insert into user_data_keys (user_id, key_no, master_no, wrapped) values ($1, 2, 1, $2)`, [alice.id, 'D'.repeat(80)])
    expect((await bodyOf(await call('GET', `/drafts/${draft.id}`))).json.draft.title).toBe('Sealed title')
    const token = (await bodyOf(await call('POST', `/drafts/${draft.id}/share-tokens`, {}))).json.token
    expect(await (await route(apiRequest(`/api/share/${token}.md`))).text()).toContain('First sealed post')
  })

  it('another user never reads it, and a tampered value answers 500 with no sealed string', async () => {
    keys = await giveKey(alice)
    const draft = await sealedDraft(alice, keys)
    expect((await call('GET', `/drafts/${draft.id}`, undefined, await db.cookieFor(bob))).status).toBe(404)
    await db.pg.query(`update drafts set title = regexp_replace(title, ':[A-Za-z0-9_-]{22}:', ':' || repeat('A', 22) || ':') where id = $1`, [draft.id])
    const got = await bodyOf(await call('GET', `/drafts/${draft.id}`))
    expect(got.status).toBe(500)
    expect(got.text).not.toContain('xenc1:')
  })
})

describe('after the cutover', () => {
  it('a value whose owner has no key row at that key_no answers 503, never plain, with no xenc1:', async () => {
    process.env.DRAFT_MASTER_KEY_1 = MASTER
    await db.pg.query(`insert into data_key_masters (master_no, fingerprint, sealing_on_since) values (1, '71afb2f9bedc6b3b', now())`)
    const draft = await db.insertDraft(alice.id, { title: LOOK_ALIKE, posts: [{ id: 'p1', text: 'plain', images: [], embeddedTweet: null }] })
    for (const [method, path] of [['GET', `/drafts/${draft.id}`], ['GET', '/drafts?published=false'], ['GET', `/drafts/${draft.id}/export?format=json`]]) {
      const got = await bodyOf(await call(method, path))
      expect(got.status).toBe(503)
      expect(got.text).not.toContain('xenc1:')
      expect(got.text).not.toContain('BBBB')
    }
  })

  it('a user key under a master that is not set answers 503 for a sealed draft', async () => {
    keys = await giveKey(alice)
    const draft = await sealedDraft(alice, keys)
    delete process.env.DRAFT_MASTER_KEY_1
    const got = await bodyOf(await call('GET', `/drafts/${draft.id}`))
    expect(got.status).toBe(503)
    expect(got.text).not.toContain('xenc1:')
  })
})

describe('the 400 rules (new plain values)', () => {
  const ok = [{ id: 'p1', text: 'fine', images: [], embeddedTweet: null }]
  it('a plain title, text or embedded tweet that looks sealed is refused on every write route', async () => {
    const draft = await db.insertDraft(alice.id)
    const bad = { id: 'p1', text: LOOK_ALIKE, images: [], embeddedTweet: null }
    for (const [method, path, body] of [
      ['POST', '/drafts', { title: LOOK_ALIKE }],
      ['POST', '/drafts', { posts: [bad] }],
      ['POST', '/drafts', { posts: [{ ...ok[0], embeddedTweet: LOOK_ALIKE }] }],
      ['PATCH', `/drafts/${draft.id}`, { title: LOOK_ALIKE }],
      ['PATCH', `/drafts/${draft.id}`, { posts: [bad] }],
      ['PATCH', `/drafts/${draft.id}/posts/p1`, { text: LOOK_ALIKE }],
      ['POST', `/drafts/${draft.id}/posts`, { text: LOOK_ALIKE }]
    ]) {
      const got = await bodyOf(await call(method, path, body))
      expect({ method, path, status: got.status }).toEqual({ method, path, status: 400 })
      expect(got.text).not.toContain('xenc1:')
    }
    expect((await db.pg.query(`select count(*)::int as n from drafts where title like 'xenc1:%' or posts::text like '%xenc1:%'`)).rows[0].n).toBe(0)
  })

  it('the post check: text not a string or over 4000, embeddedTweet not a string or null, an unknown key: 400; valid posts save', async () => {
    const draft = await db.insertDraft(alice.id)
    const cases = [{ text: 7 }, { text: 'x'.repeat(4001) }, { embeddedTweet: 5 }, { embeddedTweet: { id: 't' } }, { note: 'hi' }]
    for (const extra of cases) {
      for (const [method, path, key] of [['POST', '/drafts', 'posts'], ['PATCH', `/drafts/${draft.id}`, 'posts']]) {
        const got = await bodyOf(await call(method, path, { [key]: [{ ...ok[0], ...extra }] }))
        expect({ extra, status: got.status }).toEqual({ extra, status: 400 })
      }
    }
    const created = await bodyOf(await call('POST', '/drafts', { posts: [{ id: 'a', text: 'x'.repeat(4000), images: [], embeddedTweet: 'https://x.com/author/status/1' }, { id: 'b', text: 'y' }] }))
    expect(created.status).toBe(201)
    expect((await call('PATCH', `/drafts/${draft.id}`, { posts: [{ id: 'p1', text: 'edited' }] })).status).toBe(200)
  })

  it('a draft that holds the legacy `chars` key still saves, duplicates and creates; the key is dropped from what is sent', async () => {
    const draft = await db.insertDraft(alice.id, { posts: [{ id: 'p1', text: 'one', chars: 3, images: [], embeddedTweet: null }, { id: 'p2', text: 'two', chars: 3 }] })
    const read = (await bodyOf(await call('GET', `/drafts/${draft.id}`))).json.draft
    expect((await call('PATCH', `/drafts/${draft.id}`, { posts: read.posts })).status).toBe(200)
    expect((await call('PATCH', `/drafts/${draft.id}`, { posts: read.posts.map((p) => ({ ...p, text: `${p.text}!` })) })).status).toBe(200)
    expect((await call('POST', `/drafts/${draft.id}/duplicate`)).status).toBe(201)
    const created = await bodyOf(await call('POST', '/drafts', { posts: [{ id: 'a', text: 'x', chars: 1 }] }))
    expect(created.status).toBe(201)
    expect(created.json.draft.posts[0]).not.toHaveProperty('chars')
    expect((await bodyOf(await call('POST', '/drafts', { posts: [{ id: 'a', text: 'x', other: 1 }] }))).status).toBe(400)
  })

  it('the post text and embedded tweet from before a one-post edit are opened too', async () => {
    keys = await giveKey(alice)
    const draft = await sealedDraft(alice, keys)
    const res = await call('PATCH', `/drafts/${draft.id}/posts/p1`, { text: 'New text', embeddedTweet: 'https://x.com/a/status/1' })
    expect(res.status).toBe(200)
    expect(res[PREVIOUS_POST]).toMatchObject({ text: 'First sealed post', embeddedTweet: 'https://x.test/status/1' })
  })

  it('GET /admin/status through the route shows no key, wrapped key or sealed value', async () => {
    const admin = await db.insertUser({ github_id: 960015, login: 'shaked' })
    keys = await giveKey(alice)
    await sealedDraft(alice, keys)
    const wrapped = (await db.pg.query('select wrapped from user_data_keys')).rows[0].wrapped
    const res = await route(apiRequest('/api/admin/status', { cookie: await db.cookieFor(admin), headers: { 'x-xt-admin': '1' } }))
    const text = await res.text()
    expect(res.status).toBe(200)
    expect(JSON.parse(text).data_keys.masters_set).toHaveLength(1)
    for (const secret of [MASTER, wrapped, 'xenc1:', 'Sealed title']) expect(text).not.toContain(secret)
  })

  it('a marker in an extra post key is refused with 400 and stored in no table', async () => {
    const marker = 'LEAKMARK-extra-key-9f3a'
    const draft = await db.insertDraft(alice.id)
    const logs = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => logs.push(args.join(' ')))
    for (const [method, path] of [['POST', '/drafts'], ['PATCH', `/drafts/${draft.id}`]]) {
      const got = await bodyOf(await call(method, path, { posts: [{ id: 'p1', text: 'fine', note: marker }] }))
      expect(got.status).toBe(400)
      expect(got.text).not.toContain(marker)
    }
    spy.mockRestore()
    expect(logs.join('\n')).not.toContain(marker)
    const tables = (await db.pg.query(`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)).rows
    for (const { table_name: name } of tables) {
      const hit = (await db.pg.query(`select count(*)::int as n from "${name}" t where t::text like $1`, [`%${marker}%`])).rows[0].n
      expect({ name, hit }).toEqual({ name, hit: 0 })
    }
  })
})

describe('writes stay plain, the cutover marker and the gate', () => {
  // H13b (#389) replaced the H13a rule "writes stay plain with a master set": the gate now seals (tests/api/seal-new-writes.test.js).
  it('a stored fingerprint that does not match the master: writes fail closed (503), no key row, no cutover; look-alikes still read plain', async () => {
    process.env.DRAFT_MASTER_KEY_1 = MASTER
    await db.pg.query(`insert into data_key_masters (master_no, fingerprint) values (1, '71afb2f9bedc6b3b')`) // not the test master's fingerprint
    const made = await bodyOf(await call('POST', '/drafts', { title: 'Plain title', posts: [{ id: 'a', text: 'Plain text', images: [], embeddedTweet: 'https://twitter.com/author/status/2' }] }))
    expect(made.status).toBe(503)
    expect(made.text).not.toContain('Plain')
    expect((await db.pg.query('select count(*)::int as n from drafts')).rows[0].n).toBe(0)
    expect((await db.pg.query('select count(*)::int as n from user_data_keys')).rows[0].n).toBe(0)
    expect((await db.pg.query('select count(*)::int as n from data_key_masters where sealing_on_since is not null')).rows[0].n).toBe(0)
    const old = await db.insertDraft(alice.id, { title: LOOK_ALIKE })
    expect((await bodyOf(await call('GET', `/drafts/${old.id}`))).json.draft.title).toBe(LOOK_ALIKE)
  })

  it('the gate: with a master set and a collision count above 0, writes stay plain and admin status says why', async () => {
    process.env.DRAFT_MASTER_KEY_1 = MASTER
    await db.insertDraft(alice.id, { title: LOOK_ALIKE })
    const made = await bodyOf(await call('POST', '/drafts', { title: 'Another' }))
    expect((await db.pg.query('select title from drafts where id = $1', [made.json.draft.id])).rows[0].title).toBe('Another')
    const status = await dataKeysStatus()
    expect(status.sealing).toBe('off')
    expect(status.collisions.titles).toBe(1)
    expect(status.collisions.total).toBeGreaterThan(0)
    expect(status.sealing_on_since).toBeNull()
  })

  it('admin status: counts and 16-hex fingerprints only; no key, no value; a bad master names the variable', async () => {
    await giveKey(alice)
    const draft = await db.insertDraft(alice.id, { title: 'Secret-title-text' })
    await db.pg.query(`insert into data_key_masters (master_no, fingerprint) values (1, '71afb2f9bedc6b3b')`)
    const status = await dataKeysStatus()
    const text = JSON.stringify(status)
    expect(status.masters_set).toEqual([{ master_no: 1, fingerprint: fingerprintOf(Buffer.alloc(32, 3)) }])
    expect(status.user_keys_by_master).toEqual({ 1: 1 })
    expect(status.collisions.total).toBe(0)
    for (const secret of [MASTER, 'Secret-title-text', 'xenc1:', draft.id, (await db.pg.query('select wrapped from user_data_keys')).rows[0].wrapped]) expect(text).not.toContain(secret)
    process.env.DRAFT_MASTER_KEY_1 = 'not-a-key-value'
    const bad = await dataKeysStatus()
    expect(bad.masters_error).toContain('DRAFT_MASTER_KEY_1')
    expect(JSON.stringify(bad)).not.toContain('not-a-key-value')
  })

  it('the collision scan counts look-alikes in titles, post text, embedded tweets, revision titles and post versions, and never shows a value', async () => {
    const draft = await db.insertDraft(alice.id, { title: LOOK_ALIKE, posts: [{ id: 'p', text: LOOK_ALIKE, embeddedTweet: LOOK_ALIKE, images: [] }] })
    await db.pg.query('update drafts set title = $2, version = version + 1 where id = $1', [draft.id, 'New'])
    const found = await collisionScan((text, params) => db.pg.query(text, params))
    expect(found.titles).toBe(0)
    expect(found.posts).toBe(1)
    expect(found.revision_titles + found.post_versions).toBeGreaterThan(0)
    expect(JSON.stringify(found)).not.toContain('xenc1')
  })

  it('deleting a user removes the key rows', async () => {
    await giveKey(alice)
    await db.pg.query('delete from users where id = $1', [alice.id])
    expect((await db.pg.query('select count(*)::int as n from user_data_keys')).rows[0].n).toBe(0)
  })
})
