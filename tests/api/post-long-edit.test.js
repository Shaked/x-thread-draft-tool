// @vitest-environment node
// #661: a post already over 280 (as X counts it) may be edited when the new text is not longer.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { apiRequest, APP_URL, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const LONG = 'a'.repeat(300)
let db
let alice
let cookie
let token
let draft

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  cookie = await db.cookieFor(alice)
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing")
  const { rows } = await db.pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id", [alice.id, MCP])
  token = (await issuePair(rows[0].id)).access_token
  draft = await db.insertDraft(alice.id, {
    posts: [{ id: 'long', text: LONG, images: [], embeddedTweet: null }, { id: 'short', text: 'short', images: [], embeddedTweet: null }]
  })
})

const patch = (postId, text) => route(apiRequest(`/api/drafts/${draft.id}/posts/${postId}`, { method: 'PATCH', body: { text }, cookie }))
async function mcp(name, args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }))
  return (await res.json()).result
}
const row = async () => (await db.pg.query('select posts, version from drafts where id = $1', [draft.id])).rows[0]

describe('#661 long post edit', () => {
  it.each([['same length', 'b' + 'a'.repeat(299)], ['shorter, still long', 'a'.repeat(290)], ['280', 'a'.repeat(280)]])('REST accepts %s', async (_, text) => {
    const res = await patch('long', text)
    expect(res.status).toBe(200)
    expect((await row()).posts[0].text).toBe(text)
  })

  it.each([['same length', 'b' + 'a'.repeat(299)], ['shorter, still long', 'a'.repeat(290)], ['280', 'a'.repeat(280)]])('MCP accepts %s', async (_, text) => {
    const res = await mcp('update_post', { id: draft.id, post_id: 'long', text })
    expect(res.isError).not.toBe(true)
    expect((await row()).posts[0].text).toBe(text)
  })

  it('REST refuses growth with the long-post message and changes nothing', async () => {
    const before = await row()
    const res = await patch('long', 'a'.repeat(301))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('This post is already 300 characters as X counts them. An edit can not make it longer (you sent 301).')
    expect(await row()).toEqual(before)
  })

  it('MCP refuses growth with the long-post message and changes nothing', async () => {
    const before = await row()
    const res = await mcp('update_post', { id: draft.id, post_id: 'long', text: 'a'.repeat(301) })
    expect(res.isError).toBe(true)
    expect(JSON.stringify(res.content)).toContain('This post is already 300 characters as X counts them. An edit can not make it longer (you sent 301).')
    expect(await row()).toEqual(before)
  })

  it('a short stored post still refuses 281, 141 CJK characters and 4001; a long URL passes', async () => {
    let res = await patch('short', 'a'.repeat(281))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('text must be at most 280 characters as X counts them (you sent 281).')
    expect((await patch('short', '字'.repeat(141))).status).toBe(400)
    expect((await patch('short', 'a'.repeat(4001))).status).toBe(400)
    expect((await patch('short', `https://example.com/${'a'.repeat(280)}`)).status).toBe(200)
    res = await mcp('update_post', { id: draft.id, post_id: 'short', text: 'a'.repeat(4001) })
    expect(JSON.stringify(res.content)).toMatch(/at most 4000 characters/)
  })

  it('add_post with 281 characters is still refused', async () => {
    const res = await mcp('add_post', { id: draft.id, text: 'a'.repeat(281) })
    expect(res.isError).toBe(true)
    expect(JSON.stringify(res.content)).toMatch(/at most 280 characters as X counts them/)
    const rest = await route(apiRequest(`/api/drafts/${draft.id}/posts`, { method: 'POST', body: { text: 'a'.repeat(281) }, cookie }))
    expect(rest.status).toBe(400)
  })

  it('the outline still flags the edited long post over_limit', async () => {
    await patch('long', 'a'.repeat(290))
    const res = await route(apiRequest(`/api/drafts/${draft.id}/outline`, { cookie }))
    const body = await res.json()
    expect(JSON.stringify(body)).toContain('"over_limit":true')
  })
})
