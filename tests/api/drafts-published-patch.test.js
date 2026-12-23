// @vitest-environment node
// #952: PATCH /api/drafts/:id on a published draft is a 409 with the shared message and writes nothing: with the current
// tag, with no tag and with an old tag, and for the sealed title write of an app or token. A replay of an earlier save is a 409 too.
import { randomUUID } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false }))
}))

import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { PUBLISHED_ERROR } from '../../server/routes/draft-edits.js'
import { postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
let db
let user
let cookie
let token
let key

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  user = await db.insertUser({ github_id: 9, login: 'dana' })
  cookie = await db.cookieFor(user)
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_pub_test', 'registered', 'Test') on conflict do nothing")
  const { rows } = await db.pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_pub_test', 'drafts', $2) returning id", [user.id, MCP])
  token = (await issuePair(rows[0].id)).access_token
})

const rowOf = async (id) => (await db.pg.query('select title, posts, version, is_published from drafts where id = $1', [id])).rows[0]
const patch = (id, body, ifMatch, headers = {}) =>
  route(apiRequest(`/api/drafts/${id}`, { method: 'PATCH', body, cookie, headers: { ...(ifMatch === undefined ? {} : { 'if-match': ifMatch }), ...headers } }))

async function tool(name, args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  return (await (await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) }))).json()).result
}

describe('#952 whole-draft save of a published draft', () => {
  it('answers 409 with the current tag, no tag and an old tag, and changes nothing', async () => {
    const draft = await db.insertDraft(user.id, { title: 'Kept', is_published: true, published_at: new Date() })
    // Bump the version once so an old tag differs from the current one.
    await db.pg.query('update drafts set version = version + 1 where id = $1', [draft.id])
    const before = await rowOf(draft.id)
    const body = { title: 'Changed', posts: [{ id: 'p1', text: 'changed text', images: [], embeddedTweet: null }] }
    for (const tag of [`"${before.version}"`, undefined, `"${before.version - 1}"`]) {
      const res = await patch(draft.id, body, tag)
      expect(res.status).toBe(409)
      expect((await res.json()).error).toBe(PUBLISHED_ERROR)
      expect(await rowOf(draft.id)).toEqual(before)
    }
  })

  it('a replay of an earlier successful save answers 409 once the draft is published', async () => {
    const draft = await db.insertDraft(user.id)
    const body = { title: 'Saved', posts: [{ id: 'p1', text: 'saved text', images: [], embeddedTweet: null }] }
    expect((await patch(draft.id, body)).status).toBe(200)
    await db.pg.query('update drafts set is_published = true, published_at = now() where id = $1', [draft.id])
    const before = await rowOf(draft.id)
    const res = await patch(draft.id, body)
    expect(res.status).toBe(409)
    expect(await rowOf(draft.id)).toEqual(before)
  })

  it('an unpublished draft still saves', async () => {
    const draft = await db.insertDraft(user.id)
    const res = await patch(draft.id, { title: 'New' })
    expect(res.status).toBe(200)
    expect((await rowOf(draft.id)).title).toBe('New')
  })

  it('the sealed title write of an app (update_draft) answers an error with the same message on a published locked draft, whatever the tag', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
    key = { kty: 'EC', crv: 'P-256', x, y }
    await db.pg.query(
      'insert into user_keys (user_id, public_key, wrapped_private, wrapped_private_recovery, salt, iterations) values ($1, $2::jsonb, $3, $3, $4, 600000)',
      [user.id, JSON.stringify(key), 'W'.repeat(60), 'S'.repeat(22)]
    )
    const id = randomUUID()
    const posts = [{ id: 'p1', sealed: await sealJson(key, postInfo(id, 'p1'), { text: 'secret', embeddedTweet: null }), xlen: 6, images: [] }]
    const made = await route(apiRequest('/api/drafts', { method: 'POST', cookie, body: { locked: true, id, title: await sealJson(key, titleInfo(id), 'Locked'), posts } }))
    expect(made.status).toBe(201)
    await db.pg.query('update drafts set is_published = true, published_at = now(), version = version + 1 where id = $1', [id])
    const before = await rowOf(id)
    for (const version of [before.version, undefined, before.version - 1]) {
      const result = await tool('update_draft', { id, title: 'New title', ...(version === undefined ? {} : { version }) })
      expect(result.isError).toBe(true)
      expect(JSON.stringify(result)).toContain(PUBLISHED_ERROR)
      expect(await rowOf(id)).toEqual(before)
    }
  })
})
