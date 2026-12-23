// @vitest-environment node
// #397 (E273 task H17): what the MCP tools and prompts say for a locked draft. Built on the harness of locked-drafts.test.js.
// Old header: #394 (E273 task H16, PR A): the locked draft format. The test plays the browser: it seals in Node with the same code the
// browser uses (src/utils/sealedBox.js) and opens with the private key it keeps. The server only checks shapes, moves whole
// posts and copies ciphertext. Fake data only.
import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false }))
}))

import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { PRIVATE_LINK_CREATE } from '../../server/locked-drafts.js'
import { LOCKED_READ, LOCKED_SAVED } from '../../server/mcp/locked-text.js'
import { postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
let db
let carol
let carolCookie
let carolMcp
let key // carol's key pair: the private key stays in the test, as it stays in the browser

beforeAll(async () => {
  db = await setupTestDb()
  await db.reset()
  carol = await db.insertUser({ github_id: 3, login: 'carol' })
  carolCookie = await db.cookieFor(carol)
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_locked_test', 'registered', 'Test') on conflict do nothing")
  const { rows } = await db.pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_locked_test', 'drafts', $2) returning id", [carol.id, MCP])
  carolMcp = (await issuePair(rows[0].id)).access_token
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  key = { pub: { kty: 'EC', crv: 'P-256', x, y }, priv: pair.privateKey }
  await db.pg.query(
    "insert into user_keys (user_id, public_key, wrapped_private, wrapped_private_recovery, salt, iterations) values ($1, $2::jsonb, $3, $3, $4, 600000)",
    [carol.id, JSON.stringify(key.pub), 'W'.repeat(60), 'S'.repeat(22)]
  )
})

const call = (path, { method = 'GET', body, cookie = carolCookie, headers = {} } = {}) => route(apiRequest(`/api${path}`, { method, body, cookie, headers }))
async function tool(name, args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${carolMcp}` }
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  return (await (await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) }))).json()).result
}

const sealedPost = async (draftId, id, text, embeddedTweet = null) => ({
  id,
  sealed: await sealJson(key.pub, postInfo(draftId, id), { text, embeddedTweet }),
  xlen: [...text].length,
  images: []
})

/** A locked draft made as the browser makes it: its own id, a sealed title and sealed posts. */
async function makeLocked(texts = ['first locked post', 'second locked post', 'third locked post'], title = 'Locked title') {
  const id = randomUUID()
  const posts = await Promise.all(texts.map((text, i) => sealedPost(id, `p${i + 1}`, text)))
  const res = await call('/drafts', { method: 'POST', body: { locked: true, id, title: await sealJson(key.pub, titleInfo(id), title), posts } })
  expect(res.status).toBe(201)
  return (await res.json()).draft
}

const SECRET = 'plain words that must never come back'
const text = (result) => result.content.map((part) => part.text).join('\n')
// No sealed value (a ciphertext field) and no plain text in anything a tool returns, _meta included.
const expectNoContent = (result, draft) => {
  const all = JSON.stringify(result)
  expect(all).not.toMatch(/"epk"|"sealed"|plain words|locked post|Locked title/)
  expect(all).not.toContain(draft.posts?.[0]?.sealed?.c ?? 'no-such-ciphertext')
}

describe('MCP tools on a locked draft (#397)', () => {
  it('list_drafts: "Locked draft, 3 posts" with no title; detail=full says it is locked', async () => {
    const draft = await makeLocked()
    const summary = await tool('list_drafts', {})
    expect(text(summary)).toContain('Locked draft, 3 posts / טיוטה נעולה, 3 פוסטים')
    expect(text(summary)).not.toContain('Untitled draft')
    expectNoContent(summary, draft)
    const full = await tool('list_drafts', { detail: 'full' })
    expect(text(full)).toContain(LOCKED_READ)
    expect(full.structuredContent.drafts.find((d) => d.id === draft.id).posts.map((p) => p.x_length)).toEqual([17, 18, 17])
    expectNoContent(full, draft)
  })

  it('get_draft: says it is locked (EN and HE) and the view _meta has no posts', async () => {
    const draft = await makeLocked()
    const res = await tool('get_draft', { id: draft.id })
    expect(res.isError).toBe(false)
    expect(text(res)).toContain("This draft is locked. Open it in the browser to read it. You can still add a post or replace a post's text.")
    expect(text(res)).toContain('הטיוטה הזאת נעולה')
    expect(res._meta['x-thread/posts']).toBeUndefined()
    expect(text(res)).not.toContain('Post text to copy')
    expectNoContent(res, draft)
  })

  it('get_draft with view card answers a locked draft as a full read (#1021)', async () => {
    const draft = await makeLocked()
    const res = await tool('get_draft', { id: draft.id, view: 'card' })
    expect(res).toEqual(await tool('get_draft', { id: draft.id }))
    expectNoContent(res, draft)
  })

  it('get_draft_outline: counts and X length, no preview, no tweet or image list', async () => {
    const draft = await makeLocked()
    const res = await tool('get_draft_outline', { id: draft.id })
    expect(text(res)).toContain('Locked draft, 3 posts. X length of each post: 1: 17, 2: 18, 3: 17.')
    expect(text(res)).toContain('טיוטה נעולה, 3 פוסטים')
    expect(res.structuredContent.draft.posts.every((p) => p.preview === '' && !('embeddedTweet' in p) && !('images' in p))).toBe(true)
    expect(text(res)).not.toContain('Call get_draft for the text')
    expectNoContent(res, draft)
  })

  it('export_draft: an error that says it is locked', async () => {
    const draft = await makeLocked()
    const res = await tool('export_draft', { id: draft.id })
    expect(res.isError).toBe(true)
    expect(text(res)).toContain(LOCKED_READ)
    expectNoContent(res, draft)
  })

  it('update_post and add_post: saved, cannot be read back, no posts in _meta, nothing of the text in the result', async () => {
    const draft = await makeLocked()
    const updated = await tool('update_post', { id: draft.id, post_id: 'p1', text: SECRET })
    expect(updated.isError).toBe(false)
    expect(text(updated)).toContain('Saved to a locked draft. You cannot read it back.')
    expect(text(updated)).toContain('נשמר בטיוטה נעולה')
    expect(updated._meta['x-thread/posts']).toBeUndefined()
    expect(updated._meta['x-thread/changes']).toBeUndefined()
    expect(text(updated)).not.toContain('Say in one line what changed; quote')
    expect(JSON.stringify(updated)).not.toContain(SECRET)
    const added = await tool('add_post', { id: draft.id, text: SECRET })
    expect(text(added)).toContain(LOCKED_SAVED)
    expect(added._meta['x-thread/posts']).toBeUndefined()
    expect(JSON.stringify(added)).not.toContain(SECRET)
    const title = await tool('update_draft', { id: draft.id, title: SECRET })
    expect(text(title)).toContain(LOCKED_SAVED)
    expect(JSON.stringify(title)).not.toContain(SECRET)
  })

  it('create_draft with locked true: saved, cannot be read back', async () => {
    const res = await tool('create_draft', { locked: true, title: SECRET, posts: [{ text: SECRET }] })
    expect(res.isError).toBe(false)
    expect(text(res)).toContain(LOCKED_SAVED)
    expect(res._meta['x-thread/posts']).toBeUndefined()
    expect(JSON.stringify(res)).not.toContain(SECRET)
  })

  it('create_share_link: private, made in the browser', async () => {
    const draft = await makeLocked()
    const res = await tool('create_share_link', { id: draft.id })
    expect(res.isError).toBe(true)
    expect(text(res)).toContain('This draft is private. Open the link in a browser.')
    expect(JSON.stringify(res.structuredContent)).toContain(PRIVATE_LINK_CREATE.slice(0, 40))
  })

  it('a normal draft keeps its text, view posts and the old hints', async () => {
    const made = await tool('create_draft', { title: 'Plain', posts: [{ text: 'plain words' }] })
    expect(made._meta['x-thread/posts']).toHaveLength(1)
    expect(text(made)).not.toContain('Saved to a locked draft')
    const id = made.structuredContent.draft.id
    expect(text(await tool('get_draft_outline', { id }))).toContain('Call get_draft for the text')
  })

  it('the prompts that read a draft tell the model to answer that a locked draft is locked', async () => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${carolMcp}` }
    for (const name of ['tighten_draft', 'review_before_publish', 'rewrite_hook']) {
      const body = { jsonrpc: '2.0', id: 1, method: 'prompts/get', params: { name, arguments: { draft: randomUUID() } } }
      const res = await (await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) }))).json()
      const prompt = res.result.messages[0].content.text
      expect(prompt).toContain('Call `get_draft_outline`')
      expect(prompt).toContain('If it says the draft is locked, do not call `get_draft` or `export_draft`')
      expect(prompt).toContain('הטיוטה הזאת נעולה')
    }
  })
})
