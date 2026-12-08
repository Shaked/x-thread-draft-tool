// @vitest-environment node
// #660: PATCH /drafts/:id (and update_draft through it) merges each sent post into the stored post with the same id:
// a key left out keeps its stored value; null, [] and "" clear. Real route(), real SQL (PGlite), fake data.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false }))
}))
import { listBlobPrefix } from '../../server/blob.js'
import * as router from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { setQueryImpl } from '../../server/db.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const route = (request) => router.route(request)
const MCP = `${APP_URL}/api/mcp`
const EMBED = 'https://x.com/example/status/1111'

let db
let alice
let cookie
let token

// 17 posts, several with 1 to 4 images, one (post 5) with an embed and a key the editor does not know.
const seventeen = () =>
  Array.from({ length: 17 }, (_, i) => {
    const n = i + 1
    const count = n % 5 === 0 ? 4 : n % 3 === 0 ? 2 : n % 4 === 0 ? 1 : 0
    return {
      id: `p${n}`,
      text: `text ${n}`,
      images: Array.from({ length: count }, (_, k) => ({ url: `https://blob.test/p${n}-${k + 1}.png` })),
      embeddedTweet: n === 5 ? 'https://x.com/example/status/2222' : null,
      ...(n === 2 ? { note: 'extra key' } : {})
    }
  })

beforeAll(async () => {
  db = await setupTestDb()
  setQueryImpl(async (text, params = []) => {
    const result = await db.pg.query(text, params)
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
  })
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  cookie = await db.cookieFor(alice)
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing")
  const { rows } = await db.pg.query(
    "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id",
    [alice.id, MCP]
  )
  token = (await issuePair(rows[0].id)).access_token
})

const rowOf = async (id) => (await db.pg.query('select posts, version from drafts where id = $1', [id])).rows[0]
const patch = (id, body, ifMatch) =>
  route(apiRequest(`/api/drafts/${id}`, { method: 'PATCH', body, cookie, headers: ifMatch === undefined ? {} : { 'if-match': ifMatch } }))
async function mcpUpdate(args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_draft', arguments: args } }
  return (await (await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) }))).json()).result
}

describe('#660 partial update of posts', () => {
  it('REST: 17 posts sent as ids only, post 17 with an embed: everything else is as before', async () => {
    const before = seventeen()
    const draft = await db.insertDraft(alice.id, { posts: before })
    const sent = before.map((post) => ({ id: post.id }))
    sent[16] = { id: 'p17', embeddedTweet: EMBED }
    const res = await patch(draft.id, { posts: sent })
    expect(res.status).toBe(200)
    const row = await rowOf(draft.id)
    expect(row.version).toBe(2)
    expect(row.posts.slice(0, 16)).toEqual(before.slice(0, 16))
    expect(row.posts[16]).toEqual({ ...before[16], embeddedTweet: EMBED })
    expect((await res.json()).draft.posts).toEqual(row.posts)
  })

  it('MCP update_draft: the same', async () => {
    const before = seventeen()
    const draft = await db.insertDraft(alice.id, { posts: before })
    const sent = before.map((post) => ({ id: post.id }))
    sent[16] = { id: 'p17', embeddedTweet: EMBED }
    const result = await mcpUpdate({ id: draft.id, posts: sent })
    expect(result.isError).toBe(false)
    const row = await rowOf(draft.id)
    expect(row.version).toBe(2)
    expect(row.posts.slice(0, 16)).toEqual(before.slice(0, 16))
    expect(row.posts[16]).toEqual({ ...before[16], embeddedTweet: EMBED })
  })

  it('a key left out is kept; null, [] and an empty text clear', async () => {
    const draft = await db.insertDraft(alice.id, {
      posts: [
        { id: 'a', text: 'A', images: [{ url: 'https://blob.test/a-1.png' }], embeddedTweet: EMBED },
        { id: 'b', text: 'B', images: [{ url: 'https://blob.test/b-1.png' }], embeddedTweet: EMBED },
        { id: 'c', text: 'C', images: [{ url: 'https://blob.test/c-1.png' }], embeddedTweet: EMBED }
      ]
    })
    await patch(draft.id, { posts: [{ id: 'a', text: 'A2' }, { id: 'b', embeddedTweet: null, images: [] }, { id: 'c', text: '' }] })
    expect((await rowOf(draft.id)).posts).toEqual([
      { id: 'a', text: 'A2', images: [{ url: 'https://blob.test/a-1.png' }], embeddedTweet: EMBED },
      { id: 'b', text: 'B', images: [], embeddedTweet: null },
      { id: 'c', text: '', images: [{ url: 'https://blob.test/c-1.png' }], embeddedTweet: EMBED }
    ])
  })

  it('a post with an unknown id is added with empty defaults; the others are intact', async () => {
    const before = seventeen().slice(0, 3)
    const draft = await db.insertDraft(alice.id, { posts: before })
    await patch(draft.id, { posts: [{ id: 'p1' }, { id: 'new' }, { id: 'p2' }, { id: 'p3' }] })
    expect((await rowOf(draft.id)).posts).toEqual([before[0], { id: 'new', text: '', images: [], embeddedTweet: null }, before[1], before[2]])
  })

  it('posts left out of the array are removed; sent order is the saved order', async () => {
    const before = seventeen().slice(0, 4)
    const draft = await db.insertDraft(alice.id, { posts: before })
    await patch(draft.id, { posts: [{ id: 'p4' }, { id: 'p1' }] })
    expect((await rowOf(draft.id)).posts).toEqual([before[3], before[0]])
  })

  it('ids only in the stored order is a 200 with the same version and no write', async () => {
    const before = seventeen()
    const draft = await db.insertDraft(alice.id, { posts: before })
    const res = await patch(draft.id, { posts: before.map((post) => ({ id: post.id })) })
    expect(res.status).toBe(200)
    expect((await res.json()).draft.version).toBe(1)
    expect(await rowOf(draft.id)).toEqual({ posts: before, version: 1 })
  })

  it('a stale If-Match is 412 and writes nothing', async () => {
    const before = seventeen().slice(0, 3)
    const draft = await db.insertDraft(alice.id, { posts: before })
    await patch(draft.id, { title: 'Theirs' })
    const res = await patch(draft.id, { posts: [{ id: 'p1', text: 'mine' }] }, '"1"')
    expect(res.status).toBe(412)
    expect(await rowOf(draft.id)).toEqual({ posts: before, version: 2 })
  })

  it('a duplicate id in the sent array is a 400 and nothing is written (REST, #914)', async () => {
    const before = seventeen().slice(0, 2)
    const draft = await db.insertDraft(alice.id, { posts: before })
    const res = await patch(draft.id, { posts: [{ id: 'p1' }, { id: 'p2' }, { id: 'p1' }] })
    expect(res.status).toBe(400)
    expect((await rowOf(draft.id)).posts).toEqual(before)
  })

  it('MCP: a duplicate id becomes a new empty post', async () => {
    const before = seventeen().slice(0, 2)
    const draft = await db.insertDraft(alice.id, { posts: before })
    await mcpUpdate({ id: draft.id, posts: [{ id: 'p1' }, { id: 'p2' }, { id: 'p1' }] })
    const { posts } = await rowOf(draft.id)
    expect(posts.slice(0, 2)).toEqual(before)
    expect(posts[2]).toEqual({ id: expect.any(String), text: '', images: [], embeddedTweet: null })
    expect(posts[2].id).not.toBe('p1')
  })

  it('reorder by ids keeps every post data', async () => {
    const before = seventeen().slice(0, 5)
    const draft = await db.insertDraft(alice.id, { posts: before })
    await patch(draft.id, { posts: [{ id: 'p3' }, { id: 'p1' }, { id: 'p5' }, { id: 'p2' }, { id: 'p4' }] })
    expect((await rowOf(draft.id)).posts).toEqual([before[2], before[0], before[4], before[1], before[3]])
  })

  it('a write leaves revision 2 with only the changed post, and restoring revision 1 brings back the original', async () => {
    const url = (name) => `https://store.public.blob.vercel-storage.com/drafts/${alice.id}/d/${name}`
    const original = [
      { id: 'p1', text: 'one', images: [{ url: url('p1-1.png') }, { url: url('p1-2.png') }], embeddedTweet: EMBED },
      { id: 'p2', text: 'two', images: [{ url: url('p2-1.png') }], embeddedTweet: null }
    ]
    const draft = await db.insertDraft(alice.id, { posts: original })
    const revs = async () => (await db.pg.query('select seq from draft_revisions where draft_id = $1 order by seq', [draft.id])).rows.map((r) => r.seq)
    expect(await revs()).toEqual([1])

    const res = await patch(draft.id, { posts: [{ id: 'p1', text: 'changed' }, { id: 'p2' }] })
    expect(res.status).toBe(200)
    expect(await revs()).toEqual([1, 2])
    const { rows } = await db.pg.query('select seq, post_id, body from draft_post_versions where draft_id = $1 and seq = 2 order by post_id', [draft.id])
    expect(rows).toHaveLength(1) // one row, for p1; none for the unchanged p2
    expect(rows[0].body).toEqual({ ...original[0], text: 'changed' })

    listBlobPrefix.mockResolvedValueOnce({
      files: [url('p1-1.png'), url('p1-2.png'), url('p2-1.png')].map((u) => ({ url: u, size: 10 })),
      truncated: false
    })
    const restored = await route(apiRequest(`/api/drafts/${draft.id}/revisions/1/restore`, { method: 'POST', cookie, headers: { 'if-match': '"2"' } }))
    expect(restored.status).toBe(200)
    expect((await rowOf(draft.id)).posts).toEqual(original)
  })

  it('the five embed shapes: ids only is a no-write 200; editing one text keeps every embed byte for byte', async () => {
    const shapes = [
      { id: 'e1', text: 'url', images: [], embeddedTweet: EMBED },
      { id: 'e2', text: 'null', images: [], embeddedTweet: null },
      { id: 'e3', text: 'missing', images: [] },
      { id: 'e4', text: 'empty', images: [], embeddedTweet: '' },
      { id: 'e5', text: 'blank', images: [], embeddedTweet: '   ' }
    ]
    const draft = await db.insertDraft(alice.id, { posts: shapes })
    const idsOnly = await patch(draft.id, { posts: shapes.map((post) => ({ id: post.id })) })
    expect(idsOnly.status).toBe(200)
    expect(await rowOf(draft.id)).toEqual({ posts: shapes, version: 1 })

    const edited = await patch(draft.id, { posts: shapes.map((post) => (post.id === 'e3' ? { id: 'e3', text: 'missing, edited' } : { id: post.id })) })
    expect(edited.status).toBe(200)
    const row = await rowOf(draft.id)
    expect(row.version).toBe(2)
    expect(row.posts).toEqual(shapes.map((post) => (post.id === 'e3' ? { ...post, text: 'missing, edited' } : post)))
    expect(JSON.stringify(row.posts.filter((post) => post.id !== 'e3'))).toBe(JSON.stringify(shapes.filter((post) => post.id !== 'e3')))
  })
})
