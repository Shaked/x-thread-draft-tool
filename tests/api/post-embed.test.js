// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({ putBlob: vi.fn(), deleteBlobUrls: vi.fn(async () => {}) }))

import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const URL1 = 'https://x.com/example/status/1111'
const MESSAGE = 'embeddedTweet must be null or a tweet link like https://x.com/name/status/123'
const POSTS = () =>
  Array.from({ length: 17 }, (_, i) => ({
    id: `p${i + 1}`,
    text: `post ${i + 1}`,
    images: [{ url: `https://blob.test/${i + 1}.png`, alt: `pic ${i + 1}` }, { url: `https://blob.test/${i + 1}b.png` }],
    embeddedTweet: i === 0 ? 'https://x.com/example/status/9' : null
  }))

let db
let alice
let bob
let cookie
let token

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  bob = await db.insertUser({ github_id: 2, login: 'bob' })
  cookie = await db.cookieFor(alice)
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing")
  const { rows } = await db.pg.query(
    "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id",
    [alice.id, MCP]
  )
  token = (await issuePair(rows[0].id)).access_token
})

const patch = (draftId, postId, body, headers = {}) =>
  route(apiRequest(`/api/drafts/${draftId}/posts/${postId}`, { method: 'PATCH', body, cookie, headers }))
const rowOf = async (id) => (await db.pg.query('select posts, version from drafts where id = $1', [id])).rows[0]
async function call(name, args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }))
  return (await res.json()).result
}

describe('embed links in full draft writes', () => {
  const save = (posts, id) => route(apiRequest(id ? `/api/drafts/${id}` : '/api/drafts', { method: id ? 'PATCH' : 'POST', cookie, body: { posts } }))

  it('rejects invalid addresses before writing any part of a draft', async () => {
    const draft = await db.insertDraft(alice.id, { posts: POSTS() })
    const before = await rowOf(draft.id)
    for (const embeddedTweet of ['javascript:status/1', 'https://other.test/a/status/1', 'https://x.com/a/status/1?q=2', 'https://x.com/a/status/1#x', 'http://twitter.com/a/status/1', 'https://x.com/a/status/1/extra']) {
      const body = [{ id: 'p1', text: 'changed' }, { id: 'p2', text: 'two', embeddedTweet }]
      for (const id of [undefined, draft.id]) {
        const response = await save(body, id)
        expect(response.status, embeddedTweet).toBe(400)
        expect((await response.json()).error).toBe(MESSAGE)
      }
    }
    expect(await rowOf(draft.id)).toEqual(before)
    expect((await db.pg.query('select id from drafts')).rows).toEqual([{ id: draft.id }])
  })

  it('allows either exact host, a numeric post ID and a null clear', async () => {
    const post = { id: 'a', text: 'שלום', embeddedTweet: 'https://twitter.com/user_1/status/9999999999999999999' }
    const created = await save([post])
    expect(created.status).toBe(201)
    const { draft } = await created.json()
    for (const value of [URL1, null]) {
      const updated = await save([{ id: 'a', embeddedTweet: value }], draft.id)
      expect(updated.status).toBe(200)
      expect((await rowOf(draft.id)).posts[0]).toMatchObject({ ...post, embeddedTweet: value })
    }
  })

  it('preserves an omitted legacy embed while editing the same post and allows explicit removal', async () => {
    const legacy = 'https://x.com/alice/status/123?s=20'
    const draft = await db.insertDraft(alice.id, { posts: [{ id: 'p', text: 'old', images: [], embeddedTweet: legacy }] })
    expect((await save([{ id: 'p', text: 'edited' }], draft.id)).status).toBe(200)
    expect((await rowOf(draft.id)).posts[0]).toMatchObject({ text: 'edited', embeddedTweet: legacy })
    expect((await save([{ id: 'p', embeddedTweet: null }], draft.id)).status).toBe(200)
    expect((await rowOf(draft.id)).posts[0]).toMatchObject({ text: 'edited', embeddedTweet: null })
  })

  it('enforces the same rule for a draft created through MCP', async () => {
    const answer = await call('create_draft', { posts: [{ text: 'hello', embeddedTweet: 'https://unrelated.test/a/status/1' }] })
    expect(answer.isError).toBe(true)
    expect(JSON.stringify(answer.content)).toContain('embeddedTweet')
    expect((await db.pg.query('select id from drafts')).rows).toEqual([])
  })
})

describe('PATCH /api/drafts/:id/posts/:postId with embeddedTweet', () => {
  it('sets, clears, and repeats without a write', async () => {
    const draft = await db.insertDraft(alice.id, { posts: POSTS() })
    const before = (await rowOf(draft.id)).posts
    let res = await patch(draft.id, 'p17', { embeddedTweet: URL1 })
    expect(res.status).toBe(200)
    let row = await rowOf(draft.id)
    expect(row.version).toBe(2)
    expect(row.posts[16].embeddedTweet).toBe(URL1)
    expect(row.posts.map((post, i) => (i === 16 ? { ...post, embeddedTweet: null } : post))).toEqual(before)
    const read = await (await route(apiRequest(`/api/drafts/${draft.id}`, { cookie }))).json()
    expect(read.draft.posts[16].embeddedTweet).toBe(URL1)
    expect(read.draft.posts[1].embeddedTweet).toBe(null)

    res = await patch(draft.id, 'p17', { embeddedTweet: URL1 })
    expect(res.status).toBe(200)
    expect((await rowOf(draft.id)).version).toBe(2)

    res = await patch(draft.id, 'p17', { embeddedTweet: null })
    expect(res.status).toBe(200)
    row = await rowOf(draft.id)
    expect(row.version).toBe(3)
    expect(row.posts).toEqual(before)
    const again = await (await route(apiRequest(`/api/drafts/${draft.id}`, { cookie }))).json()
    expect(again.draft.posts).toEqual(before)

    res = await patch(draft.id, 'p17', { embeddedTweet: null })
    expect(res.status).toBe(200)
    expect((await rowOf(draft.id)).version).toBe(3)
  })

  it('text and embeddedTweet in one call are one version', async () => {
    const draft = await db.insertDraft(alice.id, { posts: POSTS() })
    const res = await patch(draft.id, 'p2', { text: 'new', embeddedTweet: URL1 })
    expect(res.status).toBe(200)
    const row = await rowOf(draft.id)
    expect(row.version).toBe(2)
    expect(row.posts[1]).toMatchObject({ text: 'new', embeddedTweet: URL1 })
    expect(row.posts[1].images).toHaveLength(2)
  })

  it.each([['not a url'], ['http://x.com/a/status/1'], ['https://evil.example/a/status/1'], ['https://x.com/a/status/abc'], [''], ['  '], ['https://x.com/a/status/1?s=20'], [42]])(
    'refuses %j and writes nothing',
    async (value) => {
      const draft = await db.insertDraft(alice.id, { posts: POSTS() })
      const before = await rowOf(draft.id)
      const res = await patch(draft.id, 'p3', { embeddedTweet: value })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe(MESSAGE)
      expect(await rowOf(draft.id)).toEqual(before)
    }
  )

  it('an empty body and other keys are 400', async () => {
    const draft = await db.insertDraft(alice.id, { posts: POSTS() })
    const before = await rowOf(draft.id)
    let res = await patch(draft.id, 'p1', {})
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Give text, embeddedTweet or both')
    res = await patch(draft.id, 'p1', { images: [] })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Only text and embeddedTweet can be changed here')
    expect(await rowOf(draft.id)).toEqual(before)
  })

  it('a stale If-Match is 412 with no write; a published draft is 409; an unknown post is 404; another user is 404', async () => {
    const draft = await db.insertDraft(alice.id, { posts: POSTS() })
    const before = await rowOf(draft.id)
    expect((await patch(draft.id, 'p1', { embeddedTweet: URL1 }, { 'if-match': '"7"' })).status).toBe(412)
    expect(await rowOf(draft.id)).toEqual(before)
    expect((await patch(draft.id, 'nope', { embeddedTweet: URL1 })).status).toBe(404)
    const bobRes = await route(apiRequest(`/api/drafts/${draft.id}/posts/p1`, { method: 'PATCH', body: { embeddedTweet: URL1 }, cookie: await db.cookieFor(bob) }))
    expect(bobRes.status).toBe(404)
    await db.pg.query('update drafts set is_published = true where id = $1', [draft.id])
    expect((await patch(draft.id, 'p1', { embeddedTweet: URL1 })).status).toBe(409)
  })
})

describe('MCP update_post with embeddedTweet', () => {
  it('embed-only set and clear, text-only keeps the embed, neither is a tool error', async () => {
    const draft = await db.insertDraft(alice.id, { posts: POSTS() })
    const set = await call('update_post', { id: draft.id, post_id: 'p5', embeddedTweet: URL1 })
    expect(set.isError).toBe(false)
    expect(set._meta['x-thread/outline'].version).toBe(2)
    expect(set._meta['x-thread/posts'].find((post) => post.id === 'p5').embeddedTweet).toBe(URL1)
    expect(set._meta['x-thread/changes'].posts).toHaveLength(1)

    const text = await call('update_post', { id: draft.id, post_id: 'p5', text: 'changed' })
    expect(text.isError).toBe(false)
    expect((await rowOf(draft.id)).posts[4]).toMatchObject({ text: 'changed', embeddedTweet: URL1 })

    const cleared = await call('update_post', { id: draft.id, post_id: 'p5', embeddedTweet: null })
    expect(cleared.isError).toBe(false)
    expect((await rowOf(draft.id)).posts[4]).toMatchObject({ text: 'changed', embeddedTweet: null })
    expect((await rowOf(draft.id)).posts[4].images).toHaveLength(2)

    const neither = await call('update_post', { id: draft.id, post_id: 'p5' })
    expect(neither.isError).toBe(true)
    expect(neither.content[0].text).toContain('Give text, embeddedTweet, resolve_marks or a mix.')
    const bad = await call('update_post', { id: draft.id, post_id: 'p5', embeddedTweet: 'nope' })
    expect(bad.isError).toBe(true)
  })
})
