// @vitest-environment node
// E273 task H13b (#389, design note sections 2 to 6 and 8): new writes are sealed with the server key. Every write route
// (REST and MCP) stores sealed titles, post texts and embedded tweets; every answer is plain text; an unchanged field keeps
// its sealed string; the gate, the cutover marker and the failure cases. Fake data and a constant fake master only.
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://store.public.blob.vercel-storage.com/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false })),
  privateBlobExists: vi.fn(async () => false)
}))

import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { SEALED_RE, deriveKeys, fingerprintOf, loadMasters, open } from '../../server/data-crypto.js'
import { resetSealingGate, sealingGate } from '../../server/data-keys.js'
import { dataKeysStatus } from '../../server/admin/data-keys-status.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const MODERN = '2026-07-28'
const MASTER = Buffer.alloc(32, 7).toString('base64') // fake, constant
const OTHER_MASTER = Buffer.alloc(32, 8).toString('base64') // fake, constant
const LOOK_ALIKE = `xenc1:1:${'A'.repeat(22)}:${'B'.repeat(38)}`
const MARK = 'SEALMARK-hkqvwz'
const MARK_HE = 'חותם-hkqvwz'

let db
let alice
let cookie
let oauthToken

const call = (method, path, body, headers = {}) => route(apiRequest(`/api${path}`, { method, body, cookie, headers }))
const bodyOf = async (res) => ({ status: res.status, text: await res.clone().text(), json: await res.json().catch(() => null) })
const rowOf = async (id) => (await db.pg.query('select title, posts, version from drafts where id = $1', [id])).rows[0]
const versionsOf = async (id) => (await db.pg.query('select post_id, seq, body from draft_post_versions where draft_id = $1 order by seq, post_id', [id])).rows
const revisionTitles = async (id) => (await db.pg.query('select seq, title from draft_revisions where draft_id = $1 order by seq', [id])).rows
const count = async (sql, params = []) => (await db.pg.query(sql, params)).rows[0].n

function toolCall(name, args = {}) {
  return new Request(MCP, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${oauthToken}`,
      'mcp-protocol-version': MODERN,
      'mcp-method': 'tools/call',
      'mcp-name': name
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } } })
  })
}
const tool = async (name, args) => {
  const res = await route(toolCall(name, args))
  const text = await res.text()
  return { status: res.status, text, json: JSON.parse(text) }
}

/** The user key the server made for `user`, opened with the test master (the test plays the server's own key check). */
async function userKeysOf(user) {
  const { rows } = await db.pg.query('select key_no, master_no, wrapped from user_data_keys where user_id = $1', [user.id])
  expect(rows).toHaveLength(1)
  const { masters } = await loadMasters()
  const master = masters.get(rows[0].master_no)
  const data = new Uint8Array(Buffer.from(rows[0].wrapped, 'base64url'))
  const raw = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: data.slice(0, 12), additionalData: new TextEncoder().encode(`udk1|${user.id}|${rows[0].key_no}|${rows[0].master_no}`) },
    await crypto.subtle.importKey('raw', Buffer.from(MASTER, 'base64'), 'AES-GCM', false, ['decrypt']), data.slice(12)))
  expect(master).toBeDefined()
  return deriveKeys(raw, rows[0].key_no)
}

/** Every stored string field of one draft row is sealed (or null for an empty embed) and opens to `expected`. */
async function expectSealed(id, expected) {
  const keys = await userKeysOf(alice)
  const row = await rowOf(id)
  const at = (postId, field) => ({ userId: alice.id, draftId: id, postId, field })
  expect(row.title).toMatch(SEALED_RE)
  expect(await open(keys, at('', 'title'), row.title)).toBe(expected.title)
  expect(row.posts.map((p) => p.id)).toEqual(expected.posts.map((p) => p.id))
  for (const [i, post] of row.posts.entries()) {
    expect(post.text).toMatch(SEALED_RE)
    expect(await open(keys, at(post.id, 'text'), post.text)).toBe(expected.posts[i].text)
    if (expected.posts[i].embeddedTweet) expect(await open(keys, at(post.id, 'embeddedTweet'), post.embeddedTweet)).toBe(expected.posts[i].embeddedTweet)
    else expect(post.embeddedTweet ?? null).toBeNull()
  }
  return row
}

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  process.env.DRAFT_MASTER_KEY_1 = MASTER
  delete process.env.DRAFT_MASTER_KEY_2
  resetSealingGate()
  await db.reset()
  await db.pg.query('delete from data_key_masters')
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_seal', 'registered', 'Test') on conflict do nothing")
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  cookie = await db.cookieFor(alice)
  const { rows } = await db.pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_seal', 'drafts', $2) returning id", [alice.id, MCP])
  oauthToken = (await issuePair(rows[0].id)).access_token
})

afterEach(() => {
  delete process.env.DRAFT_MASTER_KEY_1
  delete process.env.DRAFT_MASTER_KEY_2
  resetSealingGate()
  vi.restoreAllMocks()
})

describe('every write route seals; every answer is plain', () => {
  it('REST create, PATCH draft, PATCH post, add post, publish: stored sealed, answered plain, never an xenc1: string', async () => {
    const made = await bodyOf(await call('POST', '/drafts', { title: `${MARK} title`, posts: [{ id: 'a', text: `${MARK} one`, images: [], embeddedTweet: 'https://x.com/a/status/1' }] }))
    expect(made.status).toBe(201)
    expect(made.json.draft.title).toBe(`${MARK} title`)
    expect(made.text).not.toContain('xenc1:')
    const id = made.json.draft.id
    await expectSealed(id, { title: `${MARK} title`, posts: [{ id: 'a', text: `${MARK} one`, embeddedTweet: 'https://x.com/a/status/1' }] })

    const patched = await bodyOf(await call('PATCH', `/drafts/${id}`, { title: `${MARK_HE} כותרת`, posts: [{ id: 'a' }, { id: 'b', text: `${MARK_HE} שתיים`, images: [], embeddedTweet: null }] }))
    expect(patched.status).toBe(200)
    expect(patched.json.draft.posts.map((p) => p.text)).toEqual([`${MARK} one`, `${MARK_HE} שתיים`])
    expect(patched.text).not.toContain('xenc1:')

    const post = await bodyOf(await call('PATCH', `/drafts/${id}/posts/b`, { text: `${MARK_HE} שלוש 👩‍💻` }))
    expect(post.status).toBe(200)
    expect(post.json.draft.posts[1].text).toBe(`${MARK_HE} שלוש 👩‍💻`)

    const added = await bodyOf(await call('POST', `/drafts/${id}/posts`, { text: `${MARK} four` }))
    expect(added.status).toBe(200)
    const fourth = added.json.draft.posts[2]
    expect(fourth.text).toBe(`${MARK} four`)
    expect(added.text).not.toContain('xenc1:')

    const published = await bodyOf(await call('POST', `/drafts/${id}/publish`))
    expect(published.status).toBe(200)
    expect(published.json.draft.title).toBe(`${MARK_HE} כותרת`)
    expect(published.text).not.toContain('xenc1:')
    await expectSealed(id, {
      title: `${MARK_HE} כותרת`,
      posts: [{ id: 'a', text: `${MARK} one`, embeddedTweet: 'https://x.com/a/status/1' }, { id: 'b', text: `${MARK_HE} שלוש 👩‍💻` }, { id: fourth.id, text: `${MARK} four` }]
    })
    // Every revision row holds sealed values only.
    for (const row of await revisionTitles(id)) if (row.title !== null) expect(row.title).toMatch(SEALED_RE)
    for (const row of await versionsOf(id)) if (row.body) expect(row.body.text).toMatch(SEALED_RE)
  })

  it('MCP create_draft, update_draft, update_post, add_post: stored sealed; the tool results hold plain text only', async () => {
    const created = await tool('create_draft', { title: `${MARK} mcp`, posts: [{ text: `${MARK} first` }, { text: `${MARK} second` }] })
    expect(created.json.result.isError).not.toBe(true)
    expect(created.text).not.toContain('xenc1:')
    const id = (await db.pg.query('select id from drafts where user_id = $1', [alice.id])).rows[0].id
    const posts = (await rowOf(id)).posts
    expect((await tool('update_post', { id, post_id: posts[0].id, text: `${MARK} first, edited` })).text).not.toContain('xenc1:')
    expect((await tool('add_post', { id, text: `${MARK} third` })).text).not.toContain('xenc1:')
    expect((await tool('update_draft', { id, title: `${MARK} renamed` })).text).not.toContain('xenc1:')
    const got = await tool('get_draft', { id })
    expect(got.text).toContain(`${MARK} first, edited`)
    expect(got.text).not.toContain('xenc1:')
    const row = await rowOf(id)
    await expectSealed(id, { title: `${MARK} renamed`, posts: row.posts.map((p, i) => ({ id: p.id, text: [`${MARK} first, edited`, `${MARK} second`, `${MARK} third`][i] })) })
  })

  it('duplicate seals again under the new draft and post ids; the copy opens and reuses no sealed string', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'Source', posts: [{ id: 'a', text: 'Copy me', images: [], embeddedTweet: null }] }))).json.draft.id
    const source = await rowOf(id)
    const copy = await bodyOf(await call('POST', `/drafts/${id}/duplicate`))
    expect(copy.status).toBe(201)
    expect(copy.json.draft.title).toBe('Source (copy)')
    expect(copy.json.draft.posts[0].text).toBe('Copy me')
    const stored = await expectSealed(copy.json.draft.id, { title: 'Source (copy)', posts: [{ id: copy.json.draft.posts[0].id, text: 'Copy me' }] })
    expect(stored.posts[0].text).not.toBe(source.posts[0].text)
    expect((await bodyOf(await call('GET', `/drafts/${copy.json.draft.id}/export?format=text`))).text).toContain('Copy me')
  })

  it('share page, export, revision list, revision and its word diff answer plain text', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'Shared', posts: [{ id: 'a', text: 'Alpha beta', images: [], embeddedTweet: null }] }))).json.draft.id
    await call('PATCH', `/drafts/${id}/posts/a`, { text: 'Alpha gamma' })
    const token = (await bodyOf(await call('POST', `/drafts/${id}/share-tokens`, { one_time: false }))).json.token
    const share = await bodyOf(await route(apiRequest(`/api/share/${token}`)))
    expect(share.text).toContain('Alpha gamma')
    const exported = await bodyOf(await call('GET', `/drafts/${id}/export?format=json`))
    expect(exported.text).toContain('Alpha gamma')
    const list = await bodyOf(await call('GET', `/drafts/${id}/revisions`))
    const newest = list.json.revisions[0].seq
    const rev = await bodyOf(await call('GET', `/drafts/${id}/revisions/${newest}`))
    expect(rev.json.state.posts[0].text).toBe('Alpha gamma')
    expect(JSON.stringify(rev.json.diff)).toContain('gamma')
    for (const answer of [share, exported, list, rev]) expect(answer.text).not.toContain('xenc1:')
  })

  it('restore of an old revision opens; the restored values are sealed; a restore of the current state writes nothing', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'One', posts: [{ id: 'a', text: 'First text', images: [], embeddedTweet: null }] }))).json.draft.id
    const first = (await bodyOf(await call('GET', `/drafts/${id}/revisions`))).json.revisions[0].seq
    await db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [id])
    await call('PATCH', `/drafts/${id}`, { title: 'Two', posts: [{ id: 'a', text: 'Second text' }] })
    const restored = await bodyOf(await call('POST', `/drafts/${id}/revisions/${first}/restore`))
    expect(restored.status).toBe(200)
    expect(restored.json.written).toBe(true)
    expect(restored.json.draft.title).toBe('One')
    expect(restored.json.draft.posts[0].text).toBe('First text')
    expect(restored.text).not.toContain('xenc1:')
    await expectSealed(id, { title: 'One', posts: [{ id: 'a', text: 'First text' }] })
    const again = await bodyOf(await call('POST', `/drafts/${id}/revisions/${first}/restore`))
    expect(again.json.written).toBe(false)
  })
})

describe('restore across the cutover', () => {
  it('restoring a revision written before the cutover seals every field again: draft row and the new revision rows', async () => {
    delete process.env.DRAFT_MASTER_KEY_1 // before the cutover: plain writes
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'Before title', posts: [{ id: 'a', text: 'Before text', images: [], embeddedTweet: 'https://x.com/b/status/1' }] }))).json.draft.id
    expect((await rowOf(id)).title).toBe('Before title')
    const first = (await bodyOf(await call('GET', `/drafts/${id}/revisions`))).json.revisions[0].seq
    await db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [id])

    process.env.DRAFT_MASTER_KEY_1 = MASTER // the cutover
    resetSealingGate()
    await call('PATCH', `/drafts/${id}`, { title: 'After title', posts: [{ id: 'a', text: 'After text', embeddedTweet: 'https://x.com/b/status/2' }] })
    await db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [id])
    const restored = await bodyOf(await call('POST', `/drafts/${id}/revisions/${first}/restore`))
    expect(restored.status).toBe(200)
    expect(restored.json.draft.title).toBe('Before title')
    expect(restored.json.draft.posts[0]).toMatchObject({ text: 'Before text', embeddedTweet: 'https://x.com/b/status/1' })
    await expectSealed(id, { title: 'Before title', posts: [{ id: 'a', text: 'Before text', embeddedTweet: 'https://x.com/b/status/1' }] })
    const newest = (await revisionTitles(id)).at(-1)
    expect(newest.title).toMatch(SEALED_RE)
    const rows = (await versionsOf(id)).filter((row) => row.seq === newest.seq && row.body)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.body.text).toMatch(SEALED_RE)
      expect(row.body.embeddedTweet).toMatch(SEALED_RE)
    }
  })
})

describe('unchanged fields keep their sealed string', () => {
  it('PATCH /drafts/:id with the same posts: no write, no new version, no new post version; one changed post: only it changes', async () => {
    const posts = [{ id: 'a', text: 'Keep A', images: [], embeddedTweet: 'https://x.com/a/status/1' }, { id: 'b', text: 'Keep B', images: [], embeddedTweet: null }]
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'Same', posts }))).json.draft.id
    const before = await rowOf(id)
    const versions = await versionsOf(id)
    const replay = await bodyOf(await call('PATCH', `/drafts/${id}`, { title: 'Same', posts }))
    expect(replay.status).toBe(200)
    const after = await rowOf(id)
    expect(after).toEqual(before) // byte for byte, same version
    expect(await versionsOf(id)).toEqual(versions)

    // An older revision is not merged with the next write (the trigger merges writes within a few minutes).
    await db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [id])
    await call('PATCH', `/drafts/${id}`, { posts: [posts[0], { ...posts[1], text: 'Changed B' }] })
    const changed = await rowOf(id)
    expect(changed.title).toBe(before.title)
    expect(changed.posts[0]).toEqual(before.posts[0])
    expect(changed.posts[1].text).not.toBe(before.posts[1].text)
    const fresh = (await versionsOf(id)).filter((row) => !versions.some((v) => v.seq === row.seq && v.post_id === row.post_id))
    expect(fresh.map((row) => row.body.id)).toEqual(['b']) // post_id is the history key; the body holds the post's own id
  })

  it('an image edit (add post, move) keeps every other field byte for byte', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'T', posts: [{ id: 'a', text: 'A', images: [], embeddedTweet: null }, { id: 'b', text: 'B', images: [], embeddedTweet: null }] }))).json.draft.id
    const before = await rowOf(id)
    expect((await call('POST', `/drafts/${id}/posts/b/move`, { position: 1 })).status).toBe(200)
    const after = await rowOf(id)
    expect(after.posts.map((p) => p.id)).toEqual(['b', 'a'])
    expect(after.posts[0]).toEqual(before.posts[1])
    expect(after.posts[1]).toEqual(before.posts[0])
  })

  it('replay of PATCH /drafts/:id/posts/:postId with the same text: 200, no write, no new version, on a sealed post and on an old plain post', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'R', posts: [{ id: 'a', text: 'Sealed text', images: [], embeddedTweet: null }] }))).json.draft.id
    const before = await rowOf(id)
    const replay = await call('PATCH', `/drafts/${id}/posts/a`, { text: 'Sealed text' })
    expect(replay.status).toBe(200)
    expect(await rowOf(id)).toEqual(before)

    const old = await db.insertDraft(alice.id, { title: 'Old plain', posts: [{ id: 'p', text: 'Old plain text', images: [], embeddedTweet: 'https://x.com/o/status/9' }] })
    const plainBefore = await rowOf(old.id)
    const plainReplay = await bodyOf(await call('PATCH', `/drafts/${old.id}/posts/p`, { text: 'Old plain text', embeddedTweet: 'https://x.com/o/status/9' }))
    expect(plainReplay.status).toBe(200)
    expect(plainReplay.json.draft.posts[0].text).toBe('Old plain text')
    expect(await rowOf(old.id)).toEqual(plainBefore)
    // A real change of the old plain post is sealed; the old title stays as it was until it changes.
    await call('PATCH', `/drafts/${old.id}/posts/p`, { text: 'New text' })
    const row = await rowOf(old.id)
    expect(row.title).toBe('Old plain')
    expect(row.posts[0].text).toMatch(SEALED_RE)
    expect(row.posts[0].embeddedTweet).toBe('https://x.com/o/status/9')
  })

  it('PATCH /drafts/:id on an old plain draft: the same title and posts write nothing; one changed post seals only that post', async () => {
    const posts = [{ id: 'p', text: 'Plain one', images: [], embeddedTweet: 'https://x.com/o/status/1' }, { id: 'q', text: 'Plain two', images: [], embeddedTweet: null }]
    const old = await db.insertDraft(alice.id, { title: 'Old title', posts })
    const before = await rowOf(old.id)
    expect((await call('PATCH', `/drafts/${old.id}`, { title: 'Old title', posts })).status).toBe(200)
    expect(await rowOf(old.id)).toEqual(before)
    await call('PATCH', `/drafts/${old.id}`, { title: 'Old title', posts: [posts[0], { ...posts[1], text: 'Plain two, edited' }] })
    const row = await rowOf(old.id)
    expect(row.title).toBe('Old title')
    expect(row.posts[0]).toEqual(before.posts[0])
    expect(row.posts[1].text).toMatch(SEALED_RE)
  })

  it('two sent posts with the same id each keep their own text (the hashes follow the sent order, not the id)', async () => {
    const old = await db.insertDraft(alice.id, { title: 'Dup', posts: [{ id: 'a', text: 'old', images: [], embeddedTweet: null }] })
    const res = await bodyOf(await call('PATCH', `/drafts/${old.id}`, { posts: [{ id: 'a', text: 'new', images: [], embeddedTweet: null }, { id: 'a', text: 'old', images: [], embeddedTweet: null }] }))
    expect(res.status).toBe(200)
    expect(res.json.draft.posts.map((p) => p.text)).toEqual(['new', 'old'])
  })

  it('a blank embedded tweet is stored as null, so saving the draft as read back writes nothing', async () => {
    const made = await bodyOf(await call('POST', '/drafts', { title: 'Blank', posts: [{ id: 'a', text: 'A', images: [], embeddedTweet: '  ' }] }))
    const id = made.json.draft.id
    expect((await rowOf(id)).posts[0].embeddedTweet).toBeNull()
    const read = (await bodyOf(await call('GET', `/drafts/${id}`))).json.draft
    const before = await rowOf(id)
    expect((await call('PATCH', `/drafts/${id}`, { title: read.title, posts: read.posts.map(({ id: pid, text, images, embeddedTweet }) => ({ id: pid, text, images, embeddedTweet })) })).status).toBe(200)
    expect(await rowOf(id)).toEqual(before)
  })

  it('a draft with mixed old plain and sealed posts reads and edits', async () => {
    const old = await db.insertDraft(alice.id, { title: 'Mixed', posts: [{ id: 'p', text: 'Plain one', images: [], embeddedTweet: null }] })
    await call('POST', `/drafts/${old.id}/posts`, { text: 'Sealed two' })
    const row = await rowOf(old.id)
    expect(row.posts[0].text).toBe('Plain one')
    expect(row.posts[1].text).toMatch(SEALED_RE)
    const got = await bodyOf(await call('GET', `/drafts/${old.id}`))
    expect(got.json.draft.posts.map((p) => p.text)).toEqual(['Plain one', 'Sealed two'])
  })
})

describe('the gate, the cutover marker and failures', () => {
  it('the gate passes once: fingerprint stored, sealing_on_since written once and kept; one user key, also for two first writes at once', async () => {
    expect((await dataKeysStatus()).sealing).toBe('on')
    const { rows } = await db.pg.query('select master_no, fingerprint, sealing_on_since from data_key_masters')
    expect(rows).toHaveLength(1)
    expect(rows[0].sealing_on_since).not.toBeNull()
    const since = rows[0].sealing_on_since
    const results = await Promise.all([1, 2, 3].map((n) => call('POST', '/drafts', { title: `Race ${n}` })))
    expect(results.map((r) => r.status)).toEqual([201, 201, 201])
    expect(await count('select count(*)::int as n from user_data_keys where user_id = $1', [alice.id])).toBe(1)
    resetSealingGate()
    await call('POST', '/drafts', { title: 'Later' })
    expect((await db.pg.query('select sealing_on_since from data_key_masters')).rows[0].sealing_on_since).toEqual(since)
  })

  it('a gate cached as off is checked again for a caller with no cutover flag: after another instance cut over, it fails closed', async () => {
    delete process.env.DRAFT_MASTER_KEY_1
    expect((await sealingGate()).on).toBe(false) // no master, no cutover: off, cached
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await db.pg.query("insert into data_key_masters (master_no, fingerprint, sealing_on_since) values (1, '0123456789abcdef', now())")
    const state = await sealingGate() // a caller such as the CI identity passes no flag
    expect(state.on).toBe(false)
    expect(state.failClosed).toBe(true)
  })

  it('a cutover by another instance between the first read and the scan: the gate seals, it does not fall back to plain', async () => {
    let first = true
    const run = async (text, params = []) => {
      const result = await db.pg.query(text, params)
      if (first) {
        first = false
        // Another instance cuts over and stores a sealed value right after this instance read data_key_masters.
        await db.pg.query('insert into data_key_masters (master_no, fingerprint, sealing_on_since) values (1, $1, now())', [fingerprintOf(Buffer.from(MASTER, 'base64'))])
        await db.insertDraft(alice.id, { title: LOOK_ALIKE })
      }
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    }
    const state = await sealingGate(run)
    expect(state.on).toBe(true)
  })

  it('a collision count above 0: writes stay plain, no cutover, look-alikes read plain, admin status says why', async () => {
    const look = await db.insertDraft(alice.id, { title: LOOK_ALIKE })
    const made = await bodyOf(await call('POST', '/drafts', { title: 'Stays plain' }))
    expect((await rowOf(made.json.draft.id)).title).toBe('Stays plain')
    expect(await count('select count(*)::int as n from data_key_masters where sealing_on_since is not null')).toBe(0)
    expect(await count('select count(*)::int as n from user_data_keys')).toBe(0)
    expect((await bodyOf(await call('GET', `/drafts/${look.id}`))).json.draft.title).toBe(LOOK_ALIKE)
    const status = await dataKeysStatus()
    expect(status.sealing).toBe('off')
    expect(status.sealing_reason).toContain('collision scan')
  })

  it('no master and no cutover: plain writes and one warning that names DRAFT_MASTER_KEY_1, no value', async () => {
    delete process.env.DRAFT_MASTER_KEY_1
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await call('POST', '/drafts', { title: 'Plain 1' })
    await call('POST', '/drafts', { title: 'Plain 2' })
    expect((await db.pg.query('select title from drafts order by title')).rows.map((r) => r.title)).toEqual(['Plain 1', 'Plain 2'])
    const lines = warn.mock.calls.map((args) => args.join(' ')).filter((line) => line.includes('DRAFT_MASTER_KEY_1'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain(MASTER)
    expect(await count('select count(*)::int as n from user_data_keys')).toBe(0)
  })

  it('a malformed master before the cutover (#758): plain 200 writes, no cutover, admin status names the variable, never the value', async () => {
    const BAD = 'not-a-key-value-758'
    process.env.DRAFT_MASTER_KEY_1 = BAD
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const made = await bodyOf(await call('POST', '/drafts', { title: 'Plain while bad' }))
    expect(made.status).toBe(201)
    const id = made.json.draft.id
    expect((await call('PATCH', `/drafts/${id}`, { title: 'Still plain' })).status).toBe(200)
    expect((await rowOf(id)).title).toBe('Still plain')
    expect(await count('select count(*)::int as n from data_key_masters')).toBe(0)
    expect(await count('select count(*)::int as n from user_data_keys')).toBe(0)
    const lines = warn.mock.calls.map((args) => args.join(' '))
    expect(lines.some((line) => line.includes('DRAFT_MASTER_KEY_1'))).toBe(true)
    expect(lines.join(' ')).not.toContain(BAD)
    const status = await dataKeysStatus()
    expect(status.sealing).toBe('off (bad master value)')
    expect(status.masters_error).toContain('DRAFT_MASTER_KEY_1')
    expect(status.sealing_on_since).toBeNull()
    expect(JSON.stringify(status)).not.toContain(BAD)
    // The value is fixed and the function starts again (a new deployment): the gate is worked out again and sealing turns on.
    process.env.DRAFT_MASTER_KEY_1 = MASTER
    const after = (await bodyOf(await call('POST', '/drafts', { title: 'Sealed now', posts: [{ id: 'a', text: 'One', images: [], embeddedTweet: null }] }))).json.draft.id
    await expectSealed(after, { title: 'Sealed now', posts: [{ id: 'a', text: 'One' }] })
    expect(await count('select count(*)::int as n from data_key_masters where sealing_on_since is not null')).toBe(1)
    expect((await dataKeysStatus()).sealing).toBe('on')
    expect((await bodyOf(await call('GET', `/drafts/${id}`))).json.draft.title).toBe('Still plain')
  })

  it('a malformed master after the cutover (#758): every write still answers 503 and nothing is written', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'Sealed' }))).json.draft.id
    const before = await rowOf(id)
    process.env.DRAFT_MASTER_KEY_1 = 'not-a-key-value-758'
    resetSealingGate()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await call('POST', '/drafts', { title: 'Must not be plain' })).status).toBe(503)
    expect((await call('PATCH', `/drafts/${id}`, { title: 'Nope' })).status).toBe(503)
    expect(await count('select count(*)::int as n from drafts')).toBe(1)
    expect(await rowOf(id)).toEqual(before)
    expect((await dataKeysStatus()).sealing).toBe('failed closed')
    expect(errors.mock.calls.flat().join(' ')).not.toContain('not-a-key-value-758')
  })

  it('after the cutover, master missing: every write answers 503 and nothing is written, plain or sealed; a sealed draft reads 503', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'Sealed' }))).json.draft.id
    const before = await rowOf(id)
    delete process.env.DRAFT_MASTER_KEY_1
    resetSealingGate()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const made = await bodyOf(await call('POST', '/drafts', { title: 'Must not be plain' }))
    expect(made.status).toBe(503)
    expect((await call('PATCH', `/drafts/${id}`, { title: 'Nope' })).status).toBe(503)
    expect((await call('PATCH', `/drafts/${id}/posts/${before.posts[0].id}`, { text: 'Nope' })).status).toBe(503)
    expect(await count('select count(*)::int as n from drafts')).toBe(1)
    expect(await rowOf(id)).toEqual(before)
    const read = await bodyOf(await call('GET', `/drafts/${id}`))
    expect(read.status).toBe(503)
    expect(read.text).not.toContain('xenc1:')
    expect(errors.mock.calls.flat().join(' ')).toContain('DRAFT_MASTER_KEY_1')
  })

  it('a fingerprint mismatch: no user key is made, 503, the log names the variable and never the value', async () => {
    await sealingGate() // stores master 1's fingerprint and turns sealing on
    process.env.DRAFT_MASTER_KEY_1 = OTHER_MASTER
    resetSealingGate()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const made = await bodyOf(await call('POST', '/drafts', { title: 'Wrong key' }))
    expect(made.status).toBe(503)
    expect(await count('select count(*)::int as n from user_data_keys')).toBe(0)
    expect(await count('select count(*)::int as n from drafts')).toBe(0)
    const logged = errors.mock.calls.flat().join(' ')
    expect(logged).toContain('DRAFT_MASTER_KEY_1 does not match')
    expect(logged).not.toContain(OTHER_MASTER)
    expect((await dataKeysStatus()).sealing).toBe('failed closed')
  })

  it('master 2 set: new user keys are wrapped under master 2, and master 1 values still open', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: 'Under one' }))).json.draft.id
    process.env.DRAFT_MASTER_KEY_2 = OTHER_MASTER
    resetSealingGate()
    const bob = await db.insertUser({ github_id: 2, login: 'bob' })
    const bobCookie = await db.cookieFor(bob)
    expect((await route(apiRequest('/api/drafts', { method: 'POST', body: { title: 'Bob' }, cookie: bobCookie }))).status).toBe(201)
    expect((await db.pg.query('select master_no from user_data_keys where user_id = $1', [bob.id])).rows[0].master_no).toBe(2)
    expect((await bodyOf(await call('GET', `/drafts/${id}`))).json.draft.title).toBe('Under one')
  })

  it('the marker of every write is in no table: draft tables hold sealed strings only', async () => {
    const id = (await bodyOf(await call('POST', '/drafts', { title: `${MARK} t`, posts: [{ id: 'a', text: `${MARK_HE} a`, images: [], embeddedTweet: null }] }))).json.draft.id
    await call('PATCH', `/drafts/${id}`, { title: `${MARK} t2` })
    await call('PATCH', `/drafts/${id}/posts/a`, { text: `${MARK_HE} a2` })
    await call('POST', `/drafts/${id}/posts`, { text: `${MARK} b` })
    await call('POST', `/drafts/${id}/duplicate`)
    await tool('create_thread_from_text', { text: `${MARK} from text. ${MARK_HE} more.` })
    const { rows: tables } = await db.pg.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
    const pieces = [MARK, MARK_HE].flatMap((m) => Array.from({ length: m.length - 5 }, (_, i) => m.slice(i, i + 6)))
    for (const { table_name: name } of tables) {
      const dump = JSON.stringify((await db.pg.query(`select * from "${name}"`)).rows)
      for (const piece of pieces) expect(dump.includes(piece), `${name}: ${piece}`).toBe(false)
    }
  })
})
