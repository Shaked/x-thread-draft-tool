// @vitest-environment node
// #659: the outline (REST and get_draft_outline) gives each post its embedded tweet url, or null when it has none.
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

const seventeen = (embedOn) =>
  Array.from({ length: 17 }, (_, i) => ({ id: `p${i + 1}`, text: 'x'.repeat(280), images: [], embeddedTweet: i === embedOn ? TWEET : null }))

describe('#659: GET /api/drafts/:id/outline gives each post its embed', () => {
  it('returns the stored url, and null for null, "", a missing key and blank text', async () => {
    const draft = await db.insertDraft(alice.id, {
      title: 'Embeds',
      posts: [
        { id: 'a', text: 'one', images: [], embeddedTweet: TWEET },
        { id: 'b', text: 'two', images: [], embeddedTweet: null },
        { id: 'c', text: 'three', images: [], embeddedTweet: '' },
        { id: 'd', text: 'four', images: [] },
        { id: 'e', text: 'five', images: [], embeddedTweet: '  ' }
      ]
    })
    const res = await route(apiRequest(`/api/drafts/${draft.id}/outline`, { cookie: aliceCookie }))
    expect(res.status).toBe(200)
    const { draft: outline } = await json(res)
    expect(outline.posts.map((post) => post.embeddedTweet)).toEqual([TWEET, null, null, null, null])
  })

  it('gives null for a non-string stored value (an older fixture) and keeps the stored draft unchanged', async () => {
    const draft = await db.insertDraft(alice.id, { title: 'Old', posts: [{ id: 'o', text: 'old', images: [], embeddedTweet: { id: 't1' } }] })
    const { draft: outline } = await json(await route(apiRequest(`/api/drafts/${draft.id}/outline`, { cookie: aliceCookie })))
    expect(outline.posts[0].embeddedTweet).toBeNull()
    const { rows } = await db.pg.query('select posts from drafts where id = $1', [draft.id])
    expect(rows[0].posts[0].embeddedTweet).toEqual({ id: 't1' })
  })

  it('finds an embed on post 17 of a 17-post draft, and null on the other 16', async () => {
    const draft = await db.insertDraft(alice.id, { title: 'Seventeen', posts: seventeen(16) })
    const { draft: outline } = await json(await route(apiRequest(`/api/drafts/${draft.id}/outline`, { cookie: aliceCookie })))
    expect(outline.posts[16].embeddedTweet).toBe(TWEET)
    expect(outline.posts.filter((post, i) => i !== 16).every((post) => post.embeddedTweet === null)).toBe(true)
  })
})

describe('#659: get_draft_outline gives the same embeds', () => {
  it('returns the embed of post 17 in structuredContent, and null on the others', async () => {
    const draft = await db.insertDraft(alice.id, { title: 'Seventeen', posts: seventeen(16) })
    const result = await call('get_draft_outline', { id: draft.id })
    expect(result.isError).toBe(false)
    const posts = result.structuredContent.draft.posts
    expect(posts[16].embeddedTweet).toBe(TWEET)
    expect(posts.filter((post, i) => i !== 16).map((post) => post.embeddedTweet)).toEqual(Array(16).fill(null))
  })
})
