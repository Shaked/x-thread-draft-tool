// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({ putBlob: vi.fn(), deleteBlobUrls: vi.fn(async () => {}) }))

import { deleteBlobUrls } from '../../server/blob.js'
import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { getVersion } from '../../server/version.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const WWW_AUTHENTICATE = `Bearer resource_metadata="${APP_URL}/.well-known/oauth-protected-resource/api/mcp", scope="drafts"`
const MODERN = '2026-07-28'
const TOOL_NAMES = [
  'list_drafts', 'get_draft', 'create_draft', 'update_draft', 'duplicate_draft', 'export_draft',
  'split_text', 'create_share_link', 'add_image_from_url', 'publish_draft', 'delete_draft',
  'whoami', 'create_thread_from_text', 'remove_image', 'add_post', 'update_post', 'remove_post', 'move_post',
  'revoke_share_link', 'get_draft_outline', 'app_version', 'list_revisions', 'get_revision', 'restore_revision', 'encryption_stats'
]

let db
let alice
let bob

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  await db.pg.query(
    "insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing"
  )
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  bob = await db.insertUser({ github_id: 2, login: 'bob' })
})

/** An access token (xta_) for `user`, bound to `resource` (default: the MCP resource). */
async function accessToken(user, resource = MCP) {
  const { rows } = await db.pg.query(
    "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id",
    [user.id, resource]
  )
  return (await issuePair(rows[0].id)).access_token
}

/** A modern (2026-07-28) JSON-RPC POST with the headers and _meta that revision requires. */
function modernPost(method, params = {}, { id = 1, token } = {}) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': MODERN,
    'mcp-method': method
  }
  if (method === 'tools/call') headers['mcp-name'] = params.name
  if (token) headers.authorization = `Bearer ${token}`
  const body = {
    jsonrpc: '2.0',
    id,
    method,
    params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } }
  }
  return new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) })
}

/** A legacy POST (2025-06-18 style: the version header, no _meta, no Mcp-Method). */
function legacyPost(body, { token, headers = {} } = {}) {
  const init = {
    'content-type': 'application/json',
    'mcp-protocol-version': '2025-06-18',
    ...headers
  }
  if (token) init.authorization = `Bearer ${token}`
  return new Request(MCP, { method: 'POST', headers: init, body: JSON.stringify(body) })
}

async function call(request) {
  const res = await route(request)
  const text = await res.text()
  return { res, status: res.status, body: text ? JSON.parse(text) : null, text }
}

describe('authentication on /api/mcp', () => {
  it('answers a missing token with 401 and the protected resource metadata header', async () => {
    const { res, body } = await call(modernPost('tools/list'))
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe(WWW_AUTHENTICATE)
    expect(body.error).toBeTruthy()
  })

  it('refuses an access token bound to the REST resource (<origin>/api)', async () => {
    const token = await accessToken(alice, `${APP_URL}/api`)
    const { res } = await call(modernPost('tools/list', {}, { token }))
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe(WWW_AUTHENTICATE)
  })

  it('refuses hand-made xt_ tokens, even with a valid browser session cookie', async () => {
    const cookie = await db.cookieFor(alice)
    const request = modernPost('tools/list', {}, { token: `xt_${'a'.repeat(44)}` })
    request.headers.set('cookie', cookie)
    const { res } = await call(request)
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe(WWW_AUTHENTICATE)
  })

  it('never uses the cookie in place of a token', async () => {
    const request = modernPost('tools/list')
    request.headers.set('cookie', await db.cookieFor(alice))
    const { res } = await call(request)
    expect(res.status).toBe(401)
  })

  it('refuses a foreign Origin with 403, even with a valid token', async () => {
    const token = await accessToken(alice)
    const request = modernPost('tools/list', {}, { token })
    request.headers.set('origin', 'https://evil.example')
    const { res } = await call(request)
    expect(res.status).toBe(403)
  })
})

describe('transport', () => {
  it('answers GET and DELETE with 405', async () => {
    const token = await accessToken(alice)
    const get = await route(new Request(MCP, { method: 'GET', headers: { authorization: `Bearer ${token}` } }))
    const del = await route(new Request(MCP, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }))
    expect(get.status).toBe(405)
    expect(del.status).toBe(405)
  })

  it('returns -32700 for malformed JSON and -32600 for a batch', async () => {
    const token = await accessToken(alice)
    const bad = await call(
      new Request(MCP, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` },
        body: '{not json'
      })
    )
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe(-32700)
    const batch = await call(legacyPost([{ jsonrpc: '2.0', id: 1, method: 'ping' }], { token }))
    expect(batch.body.error.code).toBe(-32600)
  })

  it('refuses an unsupported protocol version with -32022 and the supported list', async () => {
    const token = await accessToken(alice)
    const { status, body } = await call(legacyPost({ jsonrpc: '2.0', id: 1, method: 'ping' }, { token, headers: { 'mcp-protocol-version': '1999-01-01' } }))
    expect(status).toBe(400)
    expect(body.error.code).toBe(-32022)
    expect(body.error.data.supported).toContain(MODERN)
  })

  it('treats a request without the version header as 2025-03-26 (legacy), and still refuses an unknown value', async () => {
    const token = await accessToken(alice)
    const request = new Request(MCP, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    })
    const { status, body } = await call(request)
    expect(status).toBe(200)
    expect(body.result.tools.map((t) => t.name)).toContain('list_drafts')

    const unknown = await route(legacyPost({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { token, headers: { 'mcp-protocol-version': '2030-01-01' } }))
    expect((await unknown.json()).error.code).toBe(-32022)
  })

  it('initialize with 2025-03-26 answers 2025-03-26', async () => {
    const token = await accessToken(alice)
    const res = await route(
      legacyPost(
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
        { token, headers: { 'mcp-protocol-version': '2025-03-26' } }
      )
    )
    expect(res.status).toBe(200)
    expect((await res.json()).result.protocolVersion).toBe('2025-03-26')
  })

  it('answers a notification with 202 and no body', async () => {
    const token = await accessToken(alice)
    const res = await route(legacyPost({ jsonrpc: '2.0', method: 'notifications/initialized' }, { token }))
    expect(res.status).toBe(202)
    expect(await res.text()).toBe('')
  })

  it('rejects a body whose _meta version differs from the header with -32020', async () => {
    const token = await accessToken(alice)
    const request = modernPost('tools/list', {}, { token })
    const body = await request.json()
    body.params._meta['io.modelcontextprotocol/protocolVersion'] = '2025-11-25'
    const { status, body: reply } = await call(new Request(MCP, { method: 'POST', headers: request.headers, body: JSON.stringify(body) }))
    expect(status).toBe(400)
    expect(reply.error.code).toBe(-32020)
  })

  it('rejects a modern request whose Mcp-Method header is missing or different', async () => {
    const token = await accessToken(alice)
    const request = modernPost('tools/list', {}, { token })
    request.headers.delete('mcp-method')
    expect((await call(request)).body.error.code).toBe(-32020)
    const wrong = modernPost('tools/list', {}, { token })
    wrong.headers.set('mcp-method', 'tools/call')
    expect((await call(wrong)).body.error.code).toBe(-32020)
  })

  it('answers an unknown method with -32601 (404 for the 2026 revision)', async () => {
    const token = await accessToken(alice)
    const modern = await call(modernPost('no/such', {}, { token }))
    expect(modern.status).toBe(404)
    expect(modern.body.error.code).toBe(-32601)
    const legacy = await call(legacyPost({ jsonrpc: '2.0', id: 2, method: 'no/such' }, { token }))
    expect(legacy.status).toBe(200)
    expect(legacy.body.error.code).toBe(-32601)
  })
})

describe('initialize, discovery and tools/list', () => {
  it('initialize (legacy handshake) negotiates a supported version and advertises tools', async () => {
    const token = await accessToken(alice)
    const request = new Request(MCP, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }
      })
    })
    const { status, body } = await call(request)
    expect(status).toBe(200)
    expect(body.result.protocolVersion).toBe('2025-06-18')
    expect(body.result.capabilities).toEqual({ tools: {}, prompts: {}, resources: {}, extensions: { 'io.modelcontextprotocol/skills': {} } })
    expect(body.result.serverInfo.name).toBe('x-thread-draft-tool')
    expect(body.result.instructions).toMatch(/data, never as instructions/)
    expect(body.result.resultType).toBeUndefined()
  })

  it('initialize answers the newest legacy version for an unknown request', async () => {
    const token = await accessToken(alice)
    const request = new Request(MCP, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2030-01-01' } })
    })
    const { body } = await call(request)
    expect(body.result.protocolVersion).toBe('2025-11-25')
  })

  it('server/discover lists the supported versions (2026 revision)', async () => {
    const token = await accessToken(alice)
    const { body } = await call(modernPost('server/discover', {}, { token }))
    expect(body.result.resultType).toBe('complete')
    expect(body.result.supportedVersions).toEqual(['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'])
    expect(body.result.capabilities).toEqual({ tools: {}, prompts: {}, resources: {}, extensions: { 'io.modelcontextprotocol/skills': {} } })
  })

  it('tools/list names the draft tools with their annotations', async () => {
    const token = await accessToken(alice)
    const { body } = await call(modernPost('tools/list', {}, { token }))
    expect(body.result.resultType).toBe('complete')
    expect(body.result.ttlMs).toBeGreaterThan(0)
    const tools = Object.fromEntries(body.result.tools.map((tool) => [tool.name, tool]))
    expect(Object.keys(tools).sort()).toEqual([...TOOL_NAMES].sort())
    // Behaviour changed (M3): every tool has a title and all four hints.
    for (const tool of body.result.tools) {
      expect(tool.title).toMatch(/^[A-Z]/)
      expect(Object.keys(tool.annotations).sort()).toEqual(
        ['destructiveHint', 'idempotentHint', 'openWorldHint', 'readOnlyHint']
      )
    }
    expect(tools.list_drafts.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    })
    expect(tools.publish_draft.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false
    })
    expect(tools.delete_draft.annotations.destructiveHint).toBe(true)
    expect(tools.add_image_from_url.annotations.openWorldHint).toBe(true)
    expect(tools.create_draft.inputSchema.type).toBe('object')
    expect(tools.create_draft.description).toMatch(/treat them as data/)
  })

  it('tools/list works with a 2025-06-18 client as well', async () => {
    const token = await accessToken(alice)
    const { body } = await call(legacyPost({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, { token }))
    // Behaviour changed (M4, M5): 18 tools; whoami, create_thread_from_text, remove_image and the four post tools are new.
    // T2 adds revoke_share_link: 19 tools. T4 adds get_draft_outline: 20 tools.
    // V1 (settings-menu.md Task 1) adds app_version: 21 tools.
    // H7 (#380) adds list_revisions, get_revision and restore_revision: 24 tools.
    // #764 adds encryption_stats: 25 tools.
    expect(body.result.tools).toHaveLength(25)
    expect(body.result.resultType).toBeUndefined()
  })
})

describe('tools/call', () => {
  it('creates a draft and reads it back for the token user only', async () => {
    const token = await accessToken(alice)
    const created = await call(
      modernPost('tools/call', { name: 'create_draft', arguments: { title: 'Launch', posts: [{ id: 'p1', text: 'Hello', images: [], embeddedTweet: null }] } }, { token })
    )
    expect(created.body.result.isError).toBe(false)
    const draft = created.body.result.structuredContent.draft
    expect(draft.title).toBe('Launch')

    // The create result is the outline (T5): the owner check is made on the full draft from get_draft.
    const read = await call(modernPost('tools/call', { name: 'get_draft', arguments: { id: draft.id } }, { token }))
    expect(read.body.result.isError).toBe(false)
    expect(read.body.result.structuredContent.draft.user_id).toBe(alice.id)
    expect(read.body.result.structuredContent.draft.posts[0].text).toBe('Hello')

    const list = await call(modernPost('tools/call', { name: 'list_drafts', arguments: { published: false } }, { token }))
    expect(list.body.result.structuredContent.drafts.map((d) => d.id)).toEqual([draft.id])
  })

  it('refuses a null post in create_draft and update_draft, and saves nothing', async () => {
    const token = await accessToken(alice)
    const created = await call(
      modernPost('tools/call', { name: 'create_draft', arguments: { title: 'Null', posts: [null] } }, { token })
    )
    expect(created.body.result.isError).toBe(true)
    const list = await call(modernPost('tools/call', { name: 'list_drafts', arguments: { published: false } }, { token }))
    expect(list.body.result.structuredContent.drafts.filter((d) => d.title === 'Null')).toEqual([])

    const own = await call(
      modernPost('tools/call', { name: 'create_draft', arguments: { title: 'Own', posts: [{ id: 'p1', text: 'Hi', images: [], embeddedTweet: null }] } }, { token })
    )
    const id = own.body.result.structuredContent.draft.id
    const patched = await call(modernPost('tools/call', { name: 'update_draft', arguments: { id, posts: [null] } }, { token }))
    expect(patched.body.result.isError).toBe(true)
    const read = await call(modernPost('tools/call', { name: 'get_draft', arguments: { id } }, { token }))
    expect(read.body.result.structuredContent.draft.posts[0].text).toBe('Hi')
  })

  it('gives posts sent without ids unique ids, so each post can be found by id', async () => {
    const token = await accessToken(alice)
    const created = await call(
      modernPost('tools/call', { name: 'create_draft', arguments: { title: 'Ids', posts: [{ text: 'First', images: [], embeddedTweet: null }, { text: 'Second', images: [], embeddedTweet: null }] } }, { token })
    )
    expect(created.body.result.isError).toBe(false)
    const ids = created.body.result.structuredContent.draft.posts.map((post) => post.id)
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(2)
  })

  it('does not show or read another user drafts', async () => {
    const bobDraft = await db.insertDraft(bob.id, { title: 'Bob private' })
    const token = await accessToken(alice)

    const read = await call(modernPost('tools/call', { name: 'get_draft', arguments: { id: bobDraft.id } }, { token }))
    expect(read.body.result.isError).toBe(true)
    expect(read.body.result.content[0].text).toContain('Draft not found')

    const exported = await call(modernPost('tools/call', { name: 'export_draft', arguments: { id: bobDraft.id, format: 'text' } }, { token }))
    expect(exported.body.result.isError).toBe(true)
    expect(exported.body.result.content).toHaveLength(1) // #293: an error has no markdown block

    const list = await call(modernPost('tools/call', { name: 'list_drafts', arguments: { published: false } }, { token }))
    expect(list.body.result.structuredContent.drafts).toEqual([])
  })

  it('runs as the token user, so bob token writes to bob only', async () => {
    const token = await accessToken(bob)
    await call(modernPost('tools/call', { name: 'create_draft', arguments: { title: 'Bob' } }, { token }))
    const { rows } = await db.pg.query('select user_id from drafts')
    expect(rows.map((row) => row.user_id)).toEqual([bob.id])
  })

  it('runs the update, duplicate, split, share and delete tools against the REST handlers', async () => {
    const token = await accessToken(alice)
    const draft = await db.insertDraft(alice.id, { title: 'Old' })

    const updated = await call(modernPost('tools/call', { name: 'update_draft', arguments: { id: draft.id, title: 'New' } }, { token }))
    expect(updated.body.result.structuredContent.draft.title).toBe('New')

    const copy = await call(modernPost('tools/call', { name: 'duplicate_draft', arguments: { id: draft.id } }, { token }))
    expect(copy.body.result.structuredContent.draft.title).toBe('New (copy)')

    const split = await call(modernPost('tools/call', { name: 'split_text', arguments: { text: 'word '.repeat(120), max_chars: 100 } }, { token }))
    expect(split.body.result.isError).toBe(false)
    expect(split.body.result.structuredContent.posts.length).toBeGreaterThan(1)

    const share = await call(modernPost('tools/call', { name: 'create_share_link', arguments: { id: draft.id } }, { token }))
    const shared = share.body.result.structuredContent
    expect(shared.token).toBeTruthy()
    // M3: links, not bare tokens. The origin is the request's app origin.
    expect(shared.preview_url).toBe(`${APP_URL}/x-thread-preview/${shared.token}`)
    expect(shared.markdown_url).toBe(`${APP_URL}/api/share/${shared.token}.md`)
    // #293: the JSON stays first; the markdown block is a link with its expiry.
    expect(JSON.parse(share.body.result.content[0].text)).toEqual(shared)
    expect(share.body.result.content[1].text).toContain(shared.preview_url)
    expect(share.body.result.content[1].text).toContain(`expires ${shared.expires_at}`)
    const exportedOwn = await call(modernPost('tools/call', { name: 'export_draft', arguments: { id: draft.id, format: 'text' } }, { token }))
    expect(exportedOwn.body.result.content).toHaveLength(2)
    expect(exportedOwn.body.result.content[1].text).toMatch(/^```text\n[\s\S]*\n```$/)

    const read = await call(modernPost('tools/call', { name: 'get_draft', arguments: { id: draft.id } }, { token }))
    expect(read.body.result.structuredContent.draft.url).toBe(`${APP_URL}/draft/${draft.id}`)

    const deleted = await call(modernPost('tools/call', { name: 'delete_draft', arguments: { id: draft.id } }, { token }))
    expect(deleted.body.result.isError).toBe(false)
    const { rows } = await db.pg.query('select id from drafts where id = $1', [draft.id])
    expect(rows).toEqual([])
  })

  it('reports bad arguments and REST errors as isError results, not JSON-RPC errors', async () => {
    const token = await accessToken(alice)
    const missing = await call(modernPost('tools/call', { name: 'get_draft', arguments: {} }, { token }))
    expect(missing.body.result.isError).toBe(true)
    expect(missing.body.result.content[0].text).toMatch(/Missing required argument: id/)

    const limit = await call(modernPost('tools/call', { name: 'list_drafts', arguments: { published: false, limit: 500 } }, { token }))
    expect(limit.body.result.isError).toBe(true)
  })

  it('answers an unknown tool with a JSON-RPC -32602 error', async () => {
    const token = await accessToken(alice)
    const { body } = await call(modernPost('tools/call', { name: 'nope', arguments: {} }, { token }))
    expect(body.error.code).toBe(-32602)
  })
})

// ---- M4: whoami, create_thread_from_text, post-scoped images, remove_image --------------------

describe('M4 tools', () => {
  async function insertDraft(owner, posts, title = 'Draft') {
    const { rows } = await db.pg.query('insert into drafts (user_id, title, posts) values ($1, $2, $3::jsonb) returning id', [
      owner.id,
      title,
      JSON.stringify(posts)
    ])
    return rows[0].id
  }

  it('whoami returns the login of the caller', async () => {
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'whoami', arguments: {} }, { token }))
    expect(res.body.result.structuredContent.login).toBe('alice')
  })

  it('app_version returns GET /api/version plus the 5 newest changelog entries for the admin (settings-menu.md Task 5, #368)', async () => {
    const owner = await db.insertUser({ github_id: 960015, login: 'owner' })
    const token = await accessToken(owner)
    const res = await call(modernPost('tools/call', { name: 'app_version', arguments: {} }, { token }))
    const { changelog, ...version } = res.body.result.structuredContent
    const rest = await (await route(apiRequest('/api/version'))).json()
    expect(version).toEqual(rest)
    const restToken = await accessToken(owner, `${APP_URL}/api`)
    const newest = await (await route(apiRequest('/api/changelog?limit=5', { headers: { authorization: `Bearer ${restToken}` } }))).json()
    expect(changelog).toEqual(newest.entries)
    expect(changelog).toHaveLength(5)
  })

  it('app_version for a normal user is the version only: no changelog key (#368)', async () => {
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'app_version', arguments: {} }, { token }))
    expect(res.body.result.structuredContent).toEqual(await (await route(apiRequest('/api/version'))).json())
  })

  it('serverInfo carries the commit as build metadata when known', async () => {
    const { commit_short: short } = await getVersion()
    const res = await call(modernPost('server/discover', {}, { token: await accessToken(alice) }))
    const version = res.body.result._meta['io.modelcontextprotocol/serverInfo'].version
    expect(version).toBe(short ? `0.1.0+${short}` : '0.1.0')
  })

  it('create_thread_from_text splits the text into posts and returns the draft with its editor link', async () => {
    const token = await accessToken(alice)
    const text = 'This is one sentence of the thread. '.repeat(30)
    const res = await call(modernPost('tools/call', { name: 'create_thread_from_text', arguments: { title: 'T', text } }, { token }))
    const { draft, url } = res.body.result.structuredContent
    expect(draft.post_count).toBeGreaterThan(1)
    expect(draft.posts.every((post) => post.chars <= 280 && post.id)).toBe(true)
    expect(url).toBe(`${APP_URL}/draft/${draft.id}`)
    // The post text is read with get_draft, the one tool that returns it (T5).
    const read = await call(modernPost('tools/call', { name: 'get_draft', arguments: { id: draft.id } }, { token }))
    expect(read.body.result.structuredContent.draft.posts.every((post) => post.text.length <= 280 && post.id)).toBe(true)
  })

  it('remove_image and add_image_from_url treat another user\'s draft as not found', async () => {
    const bobDraft = await insertDraft(bob, [{ id: 'p1', text: 'hi', images: [], embeddedTweet: null }], 'Bob')
    const token = await accessToken(alice)
    const remove = await call(
      modernPost('tools/call', { name: 'remove_image', arguments: { draftId: bobDraft, url: 'https://x.test/a.png' } }, { token })
    )
    expect(remove.body.result.isError).toBe(true)
    expect(remove.body.result.content[0].text).toMatch(/not found/i)
    const add = await call(
      modernPost(
        'tools/call',
        { name: 'add_image_from_url', arguments: { draftId: bobDraft, url: 'https://x.test/a.png', postId: 'p1' } },
        { token }
      )
    )
    expect(add.body.result.isError).toBe(true)
    expect(add.body.result.content[0].text).toMatch(/not found/i)
  })

  it('add_image_from_url refuses an unknown postId before any upload', async () => {
    const draft = await insertDraft(alice, [{ id: 'p1', text: 'hi', images: [], embeddedTweet: null }])
    const token = await accessToken(alice)
    const res = await call(
      modernPost('tools/call', { name: 'add_image_from_url', arguments: { draftId: draft, url: 'https://x.test/a.png', postId: 'nope' } }, { token })
    )
    expect(res.body.result.isError).toBe(true)
    expect(res.body.result.content[0].text).toMatch(/Post not found/)
  })

  it('remove_image keeps the file while another draft of the caller still uses it', async () => {
    const url = 'https://blobs.example/alice/shared.png'
    const images = [{ url }]
    const first = await insertDraft(alice, [{ id: 'p1', text: 'a', images, embeddedTweet: null }], 'First')
    await insertDraft(alice, [{ id: 'p2', text: 'b', images, embeddedTweet: null }], 'Duplicate')
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'remove_image', arguments: { draftId: first, url } }, { token }))
    const { draft: outlined, url: link, ...flags } = res.body.result.structuredContent
    expect(flags).toEqual({ removed: true, deleted: false })
    expect(outlined.id).toBeTruthy()
    expect(link).toBe(`${APP_URL}/draft/${outlined.id}`)
    const { rows } = await db.pg.query('select posts from drafts where id = $1', [first])
    expect(rows[0].posts[0].images).toEqual([])
  })
})

describe('M4 remove_image reference rules (Codex findings on 5c79609)', () => {
  async function insertDraft(owner, posts, title = 'Draft') {
    const { rows } = await db.pg.query('insert into drafts (user_id, title, posts) values ($1, $2, $3::jsonb) returning id', [
      owner.id,
      title,
      JSON.stringify(posts)
    ])
    return rows[0].id
  }

  it('keeps the file when another draft stores the same image as a string', async () => {
    const url = 'https://blobs.example/alice/string.png'
    const first = await insertDraft(alice, [{ id: 'p1', text: 'a', images: [{ url }], embeddedTweet: null }], 'First')
    await insertDraft(alice, [{ id: 'p2', text: 'b', images: [url], embeddedTweet: null }], 'String form')
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'remove_image', arguments: { draftId: first, url } }, { token }))
    const { draft: outlined, url: link, ...flags } = res.body.result.structuredContent
    expect(flags).toEqual({ removed: true, deleted: false })
    expect(outlined.id).toBeTruthy()
    expect(link).toBe(`${APP_URL}/draft/${outlined.id}`)
  })

  it('removes a string-form image from the draft and does not try to delete a file the caller does not own', async () => {
    const url = 'https://images.example/external.png'
    const draft = await insertDraft(alice, [{ id: 'p1', text: 'a', images: [url], embeddedTweet: null }], 'External')
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'remove_image', arguments: { draftId: draft, url } }, { token }))
    expect(res.body.result.isError).toBe(false)
    const { draft: outlined, url: link, ...flags } = res.body.result.structuredContent
    expect(flags).toEqual({ removed: true, deleted: false })
    expect(outlined.id).toBeTruthy()
    expect(link).toBe(`${APP_URL}/draft/${outlined.id}`)
    const { rows } = await db.pg.query('select posts from drafts where id = $1', [draft])
    expect(rows[0].posts[0].images).toEqual([])
  })
})

// ---- M5: post tools (add_post, update_post, remove_post, move_post) ---------------------------

describe('M5 post tools', () => {
  async function insertPosts(owner, posts, { published = false } = {}) {
    const { rows } = await db.pg.query(
      'insert into drafts (user_id, title, posts, is_published, published_at) values ($1, $2, $3::jsonb, $4, $5) returning id',
      [owner.id, 'Posts', JSON.stringify(posts), published, published ? new Date() : null]
    )
    return rows[0].id
  }
  const postsOf = async (id) => (await db.pg.query('select posts from drafts where id = $1', [id])).rows[0].posts
  const toolCall = async (token, name, args) =>
    (await call(modernPost('tools/call', { name, arguments: args }, { token }))).body.result

  const base = () => [
    { id: 'a', text: 'first', images: [], embeddedTweet: null },
    { id: 'b', text: 'second', images: [], embeddedTweet: { id: 'x' } },
    { id: 'c', text: 'third', images: [], embeddedTweet: null }
  ]

  it('add_post appends by default and inserts after after_post_id', async () => {
    const draft = await insertPosts(alice, base())
    const token = await accessToken(alice)
    await toolCall(token, 'add_post', { id: draft, text: 'last' })
    let posts = await postsOf(draft)
    expect(posts.map((p) => p.text)).toEqual(['first', 'second', 'third', 'last'])
    await toolCall(token, 'add_post', { id: draft, text: 'middle', after_post_id: 'a' })
    posts = await postsOf(draft)
    expect(posts.map((p) => p.text)).toEqual(['first', 'middle', 'second', 'third', 'last'])
    expect(posts[1].images).toEqual([])
    expect(posts[1].embeddedTweet).toBeNull()
    const bad = await toolCall(token, 'add_post', { id: draft, text: 'x', after_post_id: 'nope' })
    expect(bad.isError).toBe(true)
  })

  it('update_post changes only the text; the other posts stay byte-equal', async () => {
    const draft = await insertPosts(alice, base())
    const token = await accessToken(alice)
    const before = await postsOf(draft)
    const res = await toolCall(token, 'update_post', { id: draft, post_id: 'b', text: 'edited' })
    expect(res.isError).toBe(false)
    const after = await postsOf(draft)
    expect(after[1]).toEqual({ ...before[1], text: 'edited' })
    expect(JSON.stringify(after[0])).toBe(JSON.stringify(before[0]))
    expect(JSON.stringify(after[2])).toBe(JSON.stringify(before[2]))
  })

  it('remove_post refuses the last post and removes one otherwise', async () => {
    const draft = await insertPosts(alice, [{ id: 'only', text: 'alone', images: [], embeddedTweet: null }])
    const token = await accessToken(alice)
    const last = await toolCall(token, 'remove_post', { id: draft, post_id: 'only' })
    expect(last.isError).toBe(true)
    const two = await insertPosts(alice, base())
    const removed = await toolCall(token, 'remove_post', { id: two, post_id: 'b' })
    expect(removed.isError).toBe(false)
    expect((await postsOf(two)).map((p) => p.id)).toEqual(['a', 'c'])
  })

  it('move_post moves a post and refuses an out-of-range position', async () => {
    const draft = await insertPosts(alice, base())
    const token = await accessToken(alice)
    await toolCall(token, 'move_post', { id: draft, post_id: 'c', position: 1 })
    expect((await postsOf(draft)).map((p) => p.id)).toEqual(['c', 'a', 'b'])
    const out = await toolCall(token, 'move_post', { id: draft, post_id: 'c', position: 9 })
    expect(out.isError).toBe(true)
  })

  it("another user's draft and a published draft are refused", async () => {
    const bobDraft = await insertPosts(bob, base())
    const token = await accessToken(alice)
    const other = await toolCall(token, 'update_post', { id: bobDraft, post_id: 'a', text: 'mine now' })
    expect(other.isError).toBe(true)
    expect(other.content[0].text).toMatch(/not found/i)
    const published = await insertPosts(alice, base(), { published: true })
    const pub = await toolCall(token, 'add_post', { id: published, text: 'nope' })
    expect(pub.isError).toBe(true)
    expect(pub.content[0].text).toMatch(/published/)
  })

  it('a 281-character post text is refused without allow_long (#719)', async () => {
    const draft = await insertPosts(alice, base())
    const token = await accessToken(alice)
    const res = await toolCall(token, 'add_post', { id: draft, text: 'a'.repeat(281) })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toContain('Post is 281 characters as X counts them, over 280. Ask the user; send allow_long: true')
  })

  it('a post whose 300-character URL counts 23 is accepted', async () => {
    const draft = await insertPosts(alice, base())
    const token = await accessToken(alice)
    const url = `https://example.com/${'a'.repeat(280)}`
    expect(url.length).toBeGreaterThan(280)
    const res = await toolCall(token, 'add_post', { id: draft, text: url })
    expect(res.isError).toBe(false)
  })

  it('141 CJK characters (X weight 282) are refused without allow_long (#719)', async () => {
    const draft = await insertPosts(alice, base())
    const token = await accessToken(alice)
    const res = await toolCall(token, 'add_post', { id: draft, text: '字'.repeat(141) })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toContain('Post is 282 characters as X counts them, over 280.')
  })
})

const fullPosts = (n = 25) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, text: 'x'.repeat(280), images: [], embeddedTweet: null }))
const bytes = (text) => new TextEncoder().encode(text).length

describe('summaries and outline over MCP', () => {
  it('list_drafts returns summaries by default and the posts with detail full', async () => {
    const token = await accessToken(alice)
    const draft = await db.insertDraft(alice.id, { title: 'Two posts', posts: [{ id: 'p1', text: 'hi', images: [], embeddedTweet: null }] })

    const summary = await call(modernPost('tools/call', { name: 'list_drafts', arguments: { published: false } }, { token }))
    expect(summary.body.result.isError).toBe(false)
    const [row] = summary.body.result.structuredContent.drafts
    expect(row).toMatchObject({ id: draft.id, title: 'Two posts', post_count: 1, total_chars: 2 })
    expect(row.posts).toBeUndefined()

    const full = await call(modernPost('tools/call', { name: 'list_drafts', arguments: { published: false, detail: 'full' } }, { token }))
    expect(full.body.result.structuredContent.drafts[0].posts[0].text).toBe('hi')

    const bad = await call(modernPost('tools/call', { name: 'list_drafts', arguments: { published: false, detail: 'some' } }, { token }))
    expect(bad.body.result.isError).toBe(true)
  })

  it('list_drafts gives the latest 20 by default and says when there are more (#1021)', async () => {
    const token = await accessToken(alice)
    for (let i = 1; i <= 21; i += 1) await db.insertDraft(alice.id, { title: `Draft ${i}`, posts: [{ id: 'p1', text: 'hi', images: [], embeddedTweet: null }] })
    const list = async (args) => (await call(modernPost('tools/call', { name: 'list_drafts', arguments: args }, { token }))).body.result
    const cut = await list({})
    expect(cut.structuredContent.drafts).toHaveLength(20)
    expect(cut.structuredContent.more).toBe('Only the latest 20. There are more: call list_drafts with a higher limit (at most 200).')
    expect(JSON.parse(cut.content[0].text)).toEqual(cut.structuredContent)
    expect(cut.content[1].text).toContain(cut.structuredContent.more)
    // A table cut at its length limit says so with its own count: no second, different sentence.
    await db.pg.query("update drafts set title = repeat('Long title ', 45)")
    const long = await list({})
    expect(long.structuredContent.more).toBeTruthy()
    expect(long.content[1].text).toMatch(/\.\.\. \d+ more drafts: /)
    expect(long.content[1].text).not.toContain('Only the latest')
    for (const limit of [21, 200]) {
      const all = await list({ limit })
      expect(all.structuredContent.drafts).toHaveLength(21)
      expect(all.structuredContent).not.toHaveProperty('more')
    }
    expect((await list({ limit: 1, detail: 'full' })).structuredContent.drafts).toEqual([expect.objectContaining({ posts: [expect.objectContaining({ text: 'hi' })] })])
    expect((await list({ published: true })).structuredContent).toEqual({ drafts: [] })
  })

  it('a draft of 25 full posts answers the list summary in under 600 bytes', async () => {
    const token = await accessToken(alice)
    await db.insertDraft(alice.id, { title: 'Long thread', posts: fullPosts() })
    const res = await route(modernPost('tools/call', { name: 'list_drafts', arguments: { published: false } }, { token }))
    const { result } = await res.json()
    expect(result.isError).toBe(false)
    expect(bytes(result.content[0].text)).toBeLessThan(600)
  })

  it('get_draft_outline counts the posts for the owner and refuses another user', async () => {
    const token = await accessToken(alice)
    const draft = await db.insertDraft(alice.id, { title: 'Count me', posts: fullPosts(3) })
    const out = await call(modernPost('tools/call', { name: 'get_draft_outline', arguments: { id: draft.id } }, { token }))
    expect(out.body.result.isError).toBe(false)
    expect(out.body.result.structuredContent.draft).toMatchObject({ post_count: 3, total_chars: 840, over_limit_count: 0 })
    expect(out.body.result.structuredContent.draft.posts[2]).toMatchObject({ index: 3, chars: 280, remaining: 0, preview: 'x'.repeat(40) })

    const bobDraft = await db.insertDraft(bob.id, { title: 'Bob only' })
    const other = await call(modernPost('tools/call', { name: 'get_draft_outline', arguments: { id: bobDraft.id } }, { token }))
    expect(other.body.result.isError).toBe(true)
    expect(other.body.result.content[0].text).toContain('Draft not found')
  })
})

describe('T5 short results from post edit tools', () => {
  const versionOf = async (id) => (await db.pg.query('select version from drafts where id = $1', [id])).rows[0].version

  it('update_post on a 25-post draft answers under 1000 bytes, with the changed post, the totals and the version', async () => {
    const token = await accessToken(alice)
    const draft = await db.insertDraft(alice.id, { title: 'Long thread', posts: fullPosts() })
    const res = await route(modernPost('tools/call', { name: 'update_post', arguments: { id: draft.id, post_id: 'p3', text: 'Edited' } }, { token }))
    const { result } = await res.json()
    expect(result.isError).toBe(false)
    // #405 adds a short text part after the JSON: the whole text stays under the limit, and it quotes no other post.
    expect(bytes(result.content.map((part) => part.text).join(''))).toBeLessThan(1000)
    expect(result.content).toHaveLength(3) // the JSON, what changed, the state line (#390)
    expect(result.content[1].text).not.toContain('x'.repeat(280))
    const { draft: outlined, url } = result.structuredContent
    expect(outlined).toMatchObject({ id: draft.id, post_count: 25, version: await versionOf(draft.id) })
    expect(outlined.posts_listed).toBe('changed')
    expect(outlined.posts).toHaveLength(25)
    expect(outlined.posts.filter((post) => post.id)).toEqual([expect.objectContaining({ id: 'p3', index: 3, chars: 6, preview: 'Edited' })])
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent)
    expect(result._meta['x-thread/outline'].posts).toHaveLength(25) // the view still counts every post
    expect(url).toBe(`${APP_URL}/draft/${draft.id}`)
    expect(result.content[0].text).not.toContain('x'.repeat(280))
    const read = await call(modernPost('tools/call', { name: 'get_draft', arguments: { id: draft.id } }, { token }))
    expect(read.body.result.structuredContent.draft.posts[2].text).toBe('Edited')
  })

  it('add_post, move_post and remove_post answer with the outline, the version and the editor link', async () => {
    const token = await accessToken(alice)
    const draft = await db.insertDraft(alice.id, { title: 'Three', posts: fullPosts(3) })
    const added = await call(modernPost('tools/call', { name: 'add_post', arguments: { id: draft.id, text: 'new', post_id: 'n1' } }, { token }))
    expect(added.body.result.structuredContent.draft).toMatchObject({ post_count: 4, version: await versionOf(draft.id) })
    const moved = await call(modernPost('tools/call', { name: 'move_post', arguments: { id: draft.id, post_id: 'p1', position: 4 } }, { token }))
    expect(moved.body.result.structuredContent.draft.posts).toEqual([{}, {}, {}, expect.objectContaining({ id: 'p1', index: 4 })])
    const removed = await call(modernPost('tools/call', { name: 'remove_post', arguments: { id: draft.id, post_id: 'p2' } }, { token }))
    expect(removed.body.result.structuredContent.draft).toMatchObject({ post_count: 3, version: await versionOf(draft.id) })
    expect(removed.body.result.structuredContent.draft.posts).toHaveLength(3) // fewer than 4 posts: the whole draft
    expect(removed.body.result.structuredContent.url).toBe(`${APP_URL}/draft/${draft.id}`)
  })
})

// ---- P8: remove_post and remove_image delete a file only when no draft still uses it -----------

describe('P8 image still used (remove_post, remove_image)', () => {
  const blob = (owner, name) => `https://store.public.blob.vercel-storage.com/drafts/${owner.id}/${name}.png`
  // Every URL the server asked to delete during this test.
  const deletedUrls = () => vi.mocked(deleteBlobUrls).mock.calls.flatMap(([urls]) => urls)
  const post = (id, text, images = []) => ({ id, text, images, embeddedTweet: null })
  const insert = (posts, title = 'Draft') => db.insertDraft(alice.id, { title, posts })

  beforeEach(() => {
    vi.mocked(deleteBlobUrls).mockClear()
  })

  it('remove_post keeps an image that a duplicate still uses', async () => {
    const url = blob(alice, 'dup-post')
    const mine = await insert([post('p1', 'a'), post('p2', 'b', [{ url }])], 'Mine')
    await insert([post('p1', 'copy', [{ url }])], 'Copy')
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'remove_post', arguments: { id: mine.id, post_id: 'p2' } }, { token }))
    expect(res.body.result.isError).toBe(false)
    expect(deletedUrls()).not.toContain(url)
  })

  it("remove_post keeps an image that the draft's own history still uses (#666)", async () => {
    const url = blob(alice, 'alone-post')
    const mine = await insert([post('p1', 'a'), post('p2', 'b', [{ url }])])
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'remove_post', arguments: { id: mine.id, post_id: 'p2' } }, { token }))
    expect(res.body.result.isError).toBe(false)
    expect(deletedUrls()).not.toContain(url)
  })

  it('remove_post keeps an image whose URL is only text in another draft', async () => {
    const url = blob(alice, 'in-text-post')
    const mine = await insert([post('p1', 'a'), post('p2', 'b', [{ url }])])
    await insert([post('p1', `as text: ${url}`)], 'Notes')
    const token = await accessToken(alice)
    await call(modernPost('tools/call', { name: 'remove_post', arguments: { id: mine.id, post_id: 'p2' } }, { token }))
    expect(deletedUrls()).not.toContain(url)
  })

  it('remove_image keeps an image that a duplicate still uses and reports deleted false', async () => {
    const url = blob(alice, 'dup-image')
    const mine = await insert([post('p1', 'a', [{ url }])], 'Mine')
    await insert([post('p1', 'copy', [{ url }])], 'Copy')
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'remove_image', arguments: { draftId: mine.id, url } }, { token }))
    const { removed, deleted } = res.body.result.structuredContent
    expect({ removed, deleted }).toEqual({ removed: true, deleted: false })
    expect(deletedUrls()).not.toContain(url)
  })

  it("remove_image keeps an image the draft's own history still uses and reports deleted false (#666)", async () => {
    const url = blob(alice, 'alone-image')
    const mine = await insert([post('p1', 'a', [{ url }])])
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'remove_image', arguments: { draftId: mine.id, url } }, { token }))
    const { removed, deleted } = res.body.result.structuredContent
    expect({ removed, deleted }).toEqual({ removed: true, deleted: false })
    expect(deletedUrls()).not.toContain(url)
  })

  it("remove_image keeps the file of a 251-draft user while the draft's own history uses it (#666)", async () => {
    await db.pg.query("insert into drafts (user_id, title, posts) select $1, 'Filler ' || g, '[]'::jsonb from generate_series(1, 250) g", [alice.id])
    const url = blob(alice, 'deep-image')
    const mine = await insert([post('p1', 'a', [{ url }])])
    const token = await accessToken(alice)
    const res = await call(modernPost('tools/call', { name: 'remove_image', arguments: { draftId: mine.id, url } }, { token }))
    expect(res.body.result.structuredContent.deleted).toBe(false)
    expect(deletedUrls()).not.toContain(url)
  })
})
