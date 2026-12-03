// @vitest-environment node
// #657: every read of a draft gives each post's embed in one shape (the tweet url, or null), and a late post's
// embed is found by get_draft. The stored draft is not changed by a read.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const TWEET = 'https://x.com/example/status/1111'
let db
let alice
let aliceCookie
let token

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing")
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  aliceCookie = await db.cookieFor(alice)
  const { rows } = await db.pg.query(
    "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id",
    [alice.id, MCP]
  )
  token = (await issuePair(rows[0].id)).access_token
})

const json = (res) => res.json()

async function rpc(method, params) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }))
  return (await res.json()).result
}
const call = (name, args) => rpc('tools/call', { name, arguments: args })

const seventeen = () =>
  Array.from({ length: 17 }, (_, i) => ({ id: `p${i + 1}`, text: 'x'.repeat(280), images: [], embeddedTweet: i === 16 ? TWEET : null }))

describe('#657: GET /api/drafts/:id gives one shape for every post', () => {
  it('returns the url, and null for null, "", a missing key and blank text, with the key always present', async () => {
    const draft = await db.insertDraft(alice.id, {
      title: 'Shapes',
      posts: [
        { id: 'a', text: 'one', images: [], embeddedTweet: TWEET },
        { id: 'b', text: 'two', images: [], embeddedTweet: null },
        { id: 'c', text: 'three', images: [], embeddedTweet: '' },
        { id: 'd', text: 'four', images: [] },
        { id: 'e', text: 'five', images: [], embeddedTweet: '  ' }
      ]
    })
    const { draft: read } = await json(await route(apiRequest(`/api/drafts/${draft.id}`, { cookie: aliceCookie })))
    expect(read.posts.map((post) => post.embeddedTweet)).toEqual([TWEET, null, null, null, null])
    expect(read.posts.every((post) => Object.prototype.hasOwnProperty.call(post, 'embeddedTweet'))).toBe(true)
  })

  it('returns a non-string stored value unchanged, and a URL with spaces around it untrimmed', async () => {
    const draft = await db.insertDraft(alice.id, {
      title: 'Unchanged',
      posts: [
        { id: 'a', text: 'one', images: [], embeddedTweet: { id: 'x' } },
        { id: 'b', text: 'two', images: [], embeddedTweet: `  ${TWEET}  ` }
      ]
    })
    const { draft: read } = await json(await route(apiRequest(`/api/drafts/${draft.id}`, { cookie: aliceCookie })))
    expect(read.posts[0].embeddedTweet).toEqual({ id: 'x' })
    expect(read.posts[1].embeddedTweet).toBe(`  ${TWEET}  `)
  })

  it('leaves the stored draft unchanged after the reads', async () => {
    const stored = [
      { id: 'a', text: 'one', images: [], embeddedTweet: '' },
      { id: 'b', text: 'two', images: [] }
    ]
    const draft = await db.insertDraft(alice.id, { title: 'Stored', posts: stored })
    await route(apiRequest(`/api/drafts/${draft.id}`, { cookie: aliceCookie }))
    const { rows } = await db.pg.query('select posts from drafts where id = $1', [draft.id])
    expect(rows[0].posts).toEqual(stored)
  })
})

describe('#657: reads of a 17-post draft with the embed on post 17', () => {
  it('get_draft has the embed of post 17 in structuredContent and in the text, and null on the other 16', async () => {
    const draft = await db.insertDraft(alice.id, { title: 'Seventeen', posts: seventeen() })
    const read = await call('get_draft', { id: draft.id })
    const posts = read.structuredContent.draft.posts
    expect(posts[16].embeddedTweet).toBe(TWEET)
    expect(posts.filter((post, i) => i !== 16).map((post) => post.embeddedTweet)).toEqual(Array(16).fill(null))
    expect(read.content[0].text).toContain(TWEET)
  })

  it('list_drafts with detail full gives the five shapes as one value each, the key on every post, and the stored row unchanged', async () => {
    const stored = [
      { id: 'a', text: 'one', images: [], embeddedTweet: TWEET },
      { id: 'b', text: 'two', images: [], embeddedTweet: null },
      { id: 'c', text: 'three', images: [], embeddedTweet: '' },
      { id: 'd', text: 'four', images: [] },
      { id: 'e', text: 'five', images: [], embeddedTweet: '  ' }
    ]
    const draft = await db.insertDraft(alice.id, { title: 'Listed shapes', posts: stored })
    const listed = await call('list_drafts', { published: false, detail: 'full' })
    const entry = listed.structuredContent.drafts.find((item) => item.id === draft.id)
    expect(entry.posts.map((post) => post.embeddedTweet)).toEqual([TWEET, null, null, null, null])
    expect(entry.posts.every((post) => Object.prototype.hasOwnProperty.call(post, 'embeddedTweet'))).toBe(true)
    const { rows } = await db.pg.query('select posts from drafts where id = $1', [draft.id])
    expect(rows[0].posts).toEqual(stored)
  })

  it('list_drafts with detail full gives the same shape', async () => {
    await db.insertDraft(alice.id, { title: 'Seventeen', posts: seventeen() })
    const listed = await call('list_drafts', { published: false, detail: 'full' })
    const draft = listed.structuredContent.drafts.find((entry) => entry.title === 'Seventeen')
    expect(draft.posts[16].embeddedTweet).toBe(TWEET)
    expect(draft.posts.filter((post, i) => i !== 16).map((post) => post.embeddedTweet)).toEqual(Array(16).fill(null))
  })
})

describe('#657: edit results do not count a blank embed as an edit', () => {
  const blankEmbeds = () => [
    { id: 'a', text: 'one', images: [{ url: 'https://x.example/1.png' }], embeddedTweet: '' },
    { id: 'b', text: 'two', images: [], embeddedTweet: '  ' }
  ]

  it('a title-only update_draft on a draft with "" and blank embeds reports no changed posts', async () => {
    const draft = await db.insertDraft(alice.id, { title: 'Before', posts: blankEmbeds() })
    const read = await call('get_draft', { id: draft.id })
    const result = await call('update_draft', { id: draft.id, title: 'After', version: read.structuredContent.draft.version })
    expect(result.isError).toBe(false)
    expect(result._meta['x-thread/changes'].posts).toEqual([])
  })

  it('update_post on one post of a draft with "" and blank embeds reports only that post', async () => {
    const draft = await db.insertDraft(alice.id, { title: 'Edit', posts: blankEmbeds() })
    const read = await call('get_draft', { id: draft.id })
    const result = await call('update_post', { id: draft.id, post_id: 'a', text: 'one, changed', version: read.structuredContent.draft.version })
    expect(result.isError).toBe(false)
    expect(result._meta['x-thread/changes'].posts.map((post) => post.id)).toEqual(['a'])
  })
})

describe('#657: a read-back save with no edit is no write', () => {
  it('a GET followed by a PATCH of the same posts keeps the version when a stored embed is ""', async () => {
    const draft = await db.insertDraft(alice.id, { title: 'Read back', posts: [{ id: 'a', text: 'one', images: [], embeddedTweet: '' }] })
    const read = await json(await route(apiRequest(`/api/drafts/${draft.id}`, { cookie: aliceCookie })))
    const res = await route(apiRequest(`/api/drafts/${draft.id}`, {
      method: 'PATCH',
      cookie: aliceCookie,
      headers: { 'if-match': `"${read.draft.version}"` },
      body: { title: read.draft.title, posts: read.draft.posts }
    }))
    expect(res.status).toBe(200)
    const { rows } = await db.pg.query('select version, posts from drafts where id = $1', [draft.id])
    expect(rows[0].version).toBe(read.draft.version)
    expect(rows[0].posts).toEqual([{ id: 'a', text: 'one', images: [], embeddedTweet: '' }])
  })
})


// E407 C7 (#688): a stored `posts` that is not a JSON array is read as an empty list, so a PATCH on such a row
// writes the submitted posts instead of failing with a 500 (migration 015 guards the same case).
describe('#688: a PATCH on a draft whose stored posts is not an array', () => {
  const sent = [{ id: 'a', text: 'written', images: [], embeddedTweet: null }]

  it.each([
    ['an object', { not: 'an array' }],
    ['a string', 'stored as text'],
    ['null', null]
  ])('writes the submitted posts when the stored posts is %s', async (_label, stored) => {
    const bob = await db.insertUser({ github_id: 2, login: 'bob' })
    const draft = await db.insertDraft(alice.id, { title: 'Not an array', posts: stored })
    const res = await route(apiRequest(`/api/drafts/${draft.id}`, { method: 'PATCH', cookie: aliceCookie, body: { posts: sent } }))
    expect(res.status).toBe(200)
    const { rows } = await db.pg.query('select version, posts from drafts where id = $1', [draft.id])
    expect(rows[0].version).toBe(draft.version + 1)
    expect(rows[0].posts).toEqual(sent)
    const bobCookie = await db.cookieFor(bob)
    const other = await route(apiRequest(`/api/drafts/${draft.id}`, { method: 'PATCH', cookie: bobCookie, body: { posts: sent } }))
    expect(other.status).toBe(404)
  })
})

describe('#710: PATCH one post of a draft whose stored posts is not an array answers 404 and writes nothing', () => {
  it.each([
    ['an object', { not: 'an array' }],
    ['a string', 'stored as text'],
    ['a number', 42]
  ])('stored posts is %s', async (_label, stored) => {
    const draft = await db.insertDraft(alice.id, { title: 'Not an array', posts: stored })
    const res = await route(apiRequest(`/api/drafts/${draft.id}/posts/p1`, { method: 'PATCH', cookie: aliceCookie, body: { text: 'changed' } }))
    expect(res.status).toBe(404)
    expect((await res.json()).error ?? '').toMatch(/not found/i)
    const { rows } = await db.pg.query('select version, posts from drafts where id = $1', [draft.id])
    expect(rows[0].version).toBe(draft.version)
    expect(rows[0].posts).toEqual(stored)
  })
})

describe('#688: an empty post list clears a draft whose stored posts is not an array', () => {
  it('PATCH posts [] writes [] at version + 1, not a no-op', async () => {
    const draft = await db.insertDraft(alice.id, { title: 'Damaged', posts: { a: 1 } })
    const res = await route(apiRequest(`/api/drafts/${draft.id}`, { method: 'PATCH', cookie: aliceCookie, body: { posts: [] } }))
    expect(res.status).toBe(200)
    const { rows } = await db.pg.query('select version, posts from drafts where id = $1', [draft.id])
    expect(rows[0].version).toBe(draft.version + 1)
    expect(rows[0].posts).toEqual([])
  })
})
