// @vitest-environment node
// #719: a post over 280 (as X counts it) is saved only with allow_long: true. The browser editor (a session) stays free on
// POST /drafts and PATCH /drafts/:id; personal-token and MCP callers need the opt-in. Nothing is written when refused.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { INSTRUCTIONS } from '../../server/mcp/server.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { createApiToken } from '../../server/tokens.js'
import { apiRequest, APP_URL, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const REFUSAL = (n, which = 'Post') => `${which} is ${n} characters as X counts them, over 280. Ask the user; send allow_long: true to keep it (X Premium shows Show more).`
let db
let alice
let cookie
let bearer
let mcpToken
let draft

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  cookie = await db.cookieFor(alice)
  bearer = `Bearer ${(await createApiToken(alice.id, { name: 'test' })).token}`
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing")
  const { rows } = await db.pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id", [alice.id, MCP])
  mcpToken = (await issuePair(rows[0].id)).access_token
  draft = await db.insertDraft(alice.id, { posts: [{ id: 'a', text: 'short', images: [], embeddedTweet: null }] })
})

const post = (text, id = 'n') => ({ id, text, images: [], embeddedTweet: null })
const send = (method, path, body, auth = {}) => route(apiRequest(path, { method, body, ...auth }))
const viaToken = (method, path, body) =>
  route(new Request(`${APP_URL}${path}`, { method, headers: { authorization: bearer, 'content-type': 'application/json' }, body: JSON.stringify(body) }))
async function mcp(name, args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${mcpToken}` }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }))
  return (await res.json()).result
}
const count = async () => (await db.pg.query('select count(*)::int as n from drafts')).rows[0].n
const stored = async () => (await db.pg.query('select posts, version from drafts where id = $1', [draft.id])).rows[0]

describe('#719 allow_long on the personal-token API', () => {
  it('POST /drafts refuses 281 without the opt-in and writes nothing; with it the draft is saved', async () => {
    const before = await count()
    const res = await viaToken('POST', '/api/drafts', { posts: [post('a'.repeat(281))] })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(REFUSAL(281))
    expect(await count()).toBe(before)
    expect((await viaToken('POST', '/api/drafts', { posts: [post('a'.repeat(280))] })).status).toBe(201)
    expect((await viaToken('POST', '/api/drafts', { posts: [post('a'.repeat(281))], allow_long: true })).status).toBe(201)
  })

  it('PATCH /drafts/:id refuses a 281 post without the opt-in and writes nothing', async () => {
    const before = await stored()
    const res = await viaToken('PATCH', `/api/drafts/${draft.id}`, { posts: [post('a'.repeat(281), 'a')] })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(REFUSAL(281))
    expect(await stored()).toEqual(before)
    const kept = await viaToken('PATCH', `/api/drafts/${draft.id}`, { posts: [post('a'.repeat(281), 'a')], allow_long: true })
    expect(kept.status).toBe(200)
    expect((await stored()).posts[0].text).toBe('a'.repeat(281))
  })

  it('names every long post of a list in one answer, with its place and length (#1045)', async () => {
    const list = [post('short', '1'), post('b'.repeat(281), '2'), post('short', '3'), post('ש'.repeat(300), '4')]
    const error = 'posts are over 280 characters as X counts them: post 2 (281), post 4 (300). Ask the user; send allow_long: true to keep them (X Premium shows Show more).'
    const before = await count()
    expect((await (await viaToken('POST', '/api/drafts', { posts: list })).json()).error).toBe(`2 ${error}`)
    const res = await mcp('create_draft', { posts: list.map(({ text }) => ({ text })) })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toContain(error)
    expect(await count()).toBe(before)
    const one = await viaToken('POST', '/api/drafts', { posts: list.slice(0, 3) })
    expect((await one.json()).error).toBe(REFUSAL(281, 'Post 2'))
  })

  it('does not name a long post that the draft already stores', async () => {
    const old = post('a'.repeat(290), 'old')
    await viaToken('PATCH', `/api/drafts/${draft.id}`, { posts: [old, post('short', 'b')], allow_long: true })
    const res = await viaToken('PATCH', `/api/drafts/${draft.id}`, { posts: [old, post('b'.repeat(281), 'b')] })
    expect((await res.json()).error).toBe(REFUSAL(281, 'Post 2'))
  })

  it('a non-boolean allow_long is a 400', async () => {
    const res = await viaToken('POST', '/api/drafts', { posts: [post('a'.repeat(281))], allow_long: 'true' })
    expect(res.status).toBe(400)
  })

  it('weights as X counts: 140 CJK (280) and a long URL pass, 141 CJK (282) and 140 emoji are refused', async () => {
    const ok = (text) => viaToken('POST', '/api/drafts', { posts: [post(text)] })
    expect((await ok('字'.repeat(140))).status).toBe(201)
    expect((await ok(`see https://example.com/${'a'.repeat(300)}`)).status).toBe(201)
    expect((await ok('字'.repeat(141))).status).toBe(400)
    const emoji = await ok('😀'.repeat(141))
    expect(emoji.status).toBe(400)
    expect((await emoji.json()).error).toBe(REFUSAL(282))
  })
})

describe('#719 the browser editor stays free', () => {
  it('a session saves 281 on POST /drafts and PATCH /drafts/:id without the opt-in', async () => {
    const created = await send('POST', '/api/drafts', { posts: [post('a'.repeat(300))] }, { cookie })
    expect(created.status).toBe(201)
    const patched = await send('PATCH', `/api/drafts/${draft.id}`, { posts: [post('a'.repeat(400), 'a')] }, { cookie })
    expect(patched.status).toBe(200)
    expect((await stored()).posts[0].text).toBe('a'.repeat(400))
  })

  it('a session is refused on the per-post routes without the opt-in', async () => {
    expect((await send('POST', `/api/drafts/${draft.id}/posts`, { text: 'a'.repeat(281) }, { cookie })).status).toBe(400)
    expect((await send('PATCH', `/api/drafts/${draft.id}/posts/a`, { text: 'a'.repeat(281) }, { cookie })).status).toBe(400)
  })
})

describe('#719 MCP create_draft and update_draft', () => {
  it('create_draft refuses 281 inside the posts list without the opt-in, nothing saved', async () => {
    const before = await count()
    const res = await mcp('create_draft', { posts: [{ text: 'fine' }, { text: 'a'.repeat(281) }] })
    expect(res.isError).toBe(true)
    expect(JSON.stringify(res.content)).toContain(REFUSAL(281, 'Post 2'))
    expect(await count()).toBe(before)
  })

  it('create_draft with allow_long saves it and the outline shows over_limit', async () => {
    const res = await mcp('create_draft', { posts: [{ text: 'a'.repeat(281) }], allow_long: true })
    expect(res.isError).not.toBe(true)
    expect(JSON.stringify(res.structuredContent)).toContain('"over_limit":true')
    expect(JSON.stringify(res.structuredContent)).toContain('"over_limit_count":1')
  })

  it('update_draft refuses 281 without the opt-in and keeps the draft; with it the post is saved', async () => {
    const before = await stored()
    const refused = await mcp('update_draft', { id: draft.id, posts: [{ id: 'a', text: 'a'.repeat(281) }] })
    expect(refused.isError).toBe(true)
    expect(JSON.stringify(refused.content)).toContain(REFUSAL(281))
    expect(await stored()).toEqual(before)
    const kept = await mcp('update_draft', { id: draft.id, posts: [{ id: 'a', text: 'a'.repeat(281) }], allow_long: true })
    expect(kept.isError).not.toBe(true)
    expect((await stored()).posts[0].text).toBe('a'.repeat(281))
  })

  it('the tool schemas describe allow_long as a boolean', async () => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${mcpToken}` }
    const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }))
    const tools = (await res.json()).result.tools
    for (const name of ['create_draft', 'update_draft', 'add_post', 'update_post']) {
      const schema = tools.find((tool) => tool.name === name).inputSchema.properties.allow_long
      expect(schema.type).toBe('boolean')
      expect(schema.description).toContain('only after the user agreed')
    }
  })

  it('consent contract: the instructions and the tool text all say allow_long needs the user to agree', async () => {
    expect(INSTRUCTIONS).toContain('allow_long')
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${mcpToken}` }
    const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }))
    const tools = (await res.json()).result.tools
    for (const name of ['add_post', 'update_post']) {
      expect(tools.find((tool) => tool.name === name).inputSchema.properties.text.description).toContain('allow_long')
    }
    expect(tools.find((tool) => tool.name === 'create_draft').inputSchema.properties.posts.description).toContain('allow_long')
  })

  it('create_thread_from_text with max_chars 500 is refused without allow_long and writes nothing; with it the thread is saved', async () => {
    const text = 'word '.repeat(200)
    const before = await count()
    const refused = await mcp('create_thread_from_text', { text, max_chars: 500 })
    expect(refused.isError).toBe(true)
    expect(JSON.stringify(refused.content)).toMatch(/posts are over 280 characters as X counts them: post 1 \(\d+\), .*Ask the user; send allow_long: true/)
    expect(await count()).toBe(before)
    const saved = await mcp('create_thread_from_text', { text, max_chars: 500, allow_long: true })
    expect(saved.isError).not.toBe(true)
    expect(JSON.stringify(saved.structuredContent)).toContain('"over_limit":true')
  })

  it('split_text only splits: max_chars 500 needs no opt-in and saves nothing', async () => {
    const before = await count()
    const res = await mcp('split_text', { text: 'word '.repeat(200), max_chars: 500 })
    expect(res.isError).not.toBe(true)
    expect(await count()).toBe(before)
  })
})

describe('#719 a stored long post sent back unchanged', () => {
  const longDraft = async () =>
    db.insertDraft(alice.id, { posts: [post('a'.repeat(300), 'long'), post('short', 'short')] })

  it('PATCH /drafts/:id by token keeps a reorder and an edit of another post; a changed long text still needs the opt-in', async () => {
    const d = await longDraft()
    const url = `/api/drafts/${d.id}`
    expect((await viaToken('PATCH', url, { posts: [post('short', 'short'), post('a'.repeat(300), 'long')] })).status).toBe(200)
    expect((await viaToken('PATCH', url, { posts: [post('short edited', 'short'), post('a'.repeat(300), 'long')] })).status).toBe(200)
    const grown = await viaToken('PATCH', url, { posts: [post('short edited', 'short'), post('a'.repeat(301), 'long')] })
    expect(grown.status).toBe(400)
    expect((await grown.json()).error).toBe(REFUSAL(301, 'Post 2'))
    const moved = await viaToken('PATCH', url, { posts: [post('a'.repeat(300), 'other-id'), post('short', 'short')] })
    expect(moved.status).toBe(400)
  })

  it('update_draft over MCP keeps a reorder of a stored long post', async () => {
    const d = await longDraft()
    const res = await mcp('update_draft', { id: d.id, posts: [{ id: 'short', text: 'short' }, { id: 'long', text: 'a'.repeat(300) }] })
    expect(res.isError).not.toBe(true)
  })
})
