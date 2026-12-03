// @vitest-environment node
// #394 (E273 task H16, PR A): the locked draft format. The test plays the browser: it seals in Node with the same code the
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
import { createApiToken } from '../../server/tokens.js'
import { LOCKED_MESSAGE } from '../../server/locked-drafts.js'
import { putBlob } from '../../server/blob.js'
import { isSealed, openBytes, openJson, postImageInfo, postInfo, sealBytes, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
let db
let carol
let dave
let carolCookie
let daveCookie
let carolToken
let carolMcp
let key // carol's key pair: the private key stays in the test, as it stays in the browser

beforeAll(async () => {
  db = await setupTestDb()
  await db.reset()
  carol = await db.insertUser({ github_id: 3, login: 'carol' })
  dave = await db.insertUser({ github_id: 4, login: 'dave' })
  carolCookie = await db.cookieFor(carol)
  daveCookie = await db.cookieFor(dave)
  carolToken = (await createApiToken(carol.id, { name: 't', expiresInDays: 1, via: 'web' })).token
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
const asToken = (path, init = {}) => call(path, { ...init, cookie: null, headers: { authorization: `Bearer ${carolToken}`, ...init.headers } })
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
const openPost = (draftId, post) => openJson(key.priv, postInfo(draftId, post.id), post.sealed)

/** A locked draft made as the browser makes it: its own id, a sealed title and sealed posts. */
async function makeLocked(texts = ['first locked post', 'second locked post', 'third locked post'], title = 'Locked title') {
  const id = randomUUID()
  const posts = await Promise.all(texts.map((text, i) => sealedPost(id, `p${i + 1}`, text)))
  const res = await call('/drafts', { method: 'POST', body: { locked: true, id, title: await sealJson(key.pub, titleInfo(id), title), posts } })
  expect(res.status).toBe(201)
  return (await res.json()).draft
}
// A later edit by the same actor merges into the last revision for 2 minutes: age it, so the next save is a revision of its own.
const ageRevisions = (id) => db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [id])
const stored = async (id) => (await db.pg.query('select title, posts, version, locked, is_published from drafts where id = $1', [id])).rows[0]

describe('the sealed box', () => {
  it('round trip: what the browser seals opens with the private key, padded to 64 bytes', async () => {
    const value = { text: 'hello שלום', embeddedTweet: 'https://x.com/a/status/1' }
    const sealed = await sealJson(key.pub, postInfo('d1', 'p1'), value)
    expect(isSealed(sealed)).toBe(true)
    expect((Buffer.from(sealed.c, 'base64url').length - 16) % 64).toBe(0)
    expect(await openJson(key.priv, postInfo('d1', 'p1'), sealed)).toEqual(value)
  })

  it('a ciphertext moved to another post or another draft does not open (HKDF info), nor with another key', async () => {
    const sealed = await sealJson(key.pub, postInfo('d1', 'p1'), { text: 'x', embeddedTweet: null })
    await expect(openJson(key.priv, postInfo('d1', 'p2'), sealed)).rejects.toMatchObject({ code: 'OPEN_FAILED' })
    await expect(openJson(key.priv, postInfo('d2', 'p1'), sealed)).rejects.toMatchObject({ code: 'OPEN_FAILED' })
    await expect(openJson(key.priv, titleInfo('d1'), sealed)).rejects.toMatchObject({ code: 'OPEN_FAILED' })
    const other = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
    await expect(openJson(other.privateKey, postInfo('d1', 'p1'), sealed)).rejects.toMatchObject({ code: 'OPEN_FAILED' })
  })
})

describe('writing a locked draft', () => {
  it('the browser creates it; the stored row is ciphertext and opens with the key', async () => {
    const draft = await makeLocked()
    expect(draft).toMatchObject({ locked: true, version: 1 })
    expect(isSealed(draft.title)).toBe(true)
    const row = await stored(draft.id)
    expect(row.locked).toBe(true)
    expect(JSON.stringify(row)).not.toContain('locked post')
    expect(row.posts.map((post) => Object.keys(post).sort())).toEqual([0, 1, 2].map(() => ['id', 'images', 'sealed', 'xlen']))
    expect(await openJson(key.priv, titleInfo(draft.id), JSON.parse(row.title))).toBe('Locked title')
    expect((await openPost(draft.id, row.posts[1])).text).toBe('second locked post')
  })

  it('creating needs the browser, a key, a new id and sealed content', async () => {
    const id = randomUUID()
    const body = { locked: true, id, posts: [await sealedPost(id, 'p1', 'x')] }
    // PR B: a token sends plain text and the server seals it; it never sends its own id or its own ciphertext (400).
    expect((await asToken('/drafts', { method: 'POST', body })).status).toBe(400)
    expect((await asToken('/drafts', { method: 'POST', body: { locked: true, posts: body.posts } })).status).toBe(400)
    expect((await call('/drafts', { method: 'POST', body, cookie: daveCookie })).status).toBe(409) // dave has no key
    expect((await call('/drafts', { method: 'POST', body: { ...body, posts: [{ id: 'p1', text: 'plain' }] } })).status).toBe(400)
    expect((await call('/drafts', { method: 'POST', body: { ...body, title: 'plain title' } })).status).toBe(400)
    expect((await call('/drafts', { method: 'POST', body: { ...body, id: 'not-a-uuid' } })).status).toBe(400)
    expect((await call('/drafts', { method: 'POST', body })).status).toBe(201)
    expect((await call('/drafts', { method: 'POST', body })).status).toBe(409) // the id exists
  })

  it('the server refuses plain text, title or embeddedTweet from the browser on a locked draft (400), and changes nothing', async () => {
    const draft = await makeLocked()
    const before = await stored(draft.id)
    for (const body of [{ title: 'plain' }, { posts: [{ id: 'p1', text: 'plain' }] }, { posts: [{ id: 'p1', embeddedTweet: 'https://x.com/a/status/1' }] }, { posts: [{ id: 'p1' }] }]) {
      expect((await call(`/drafts/${draft.id}`, { method: 'PATCH', body })).status, JSON.stringify(body)).toBe(400)
    }
    expect((await call(`/drafts/${draft.id}/posts/p1`, { method: 'PATCH', body: { text: 'plain' } })).status).toBe(400)
    expect((await call(`/drafts/${draft.id}/posts/p1`, { method: 'PATCH', body: { embeddedTweet: null } })).status).toBe(400)
    expect(await stored(draft.id)).toEqual(before)
  })

  it('the browser clears a locked title with null, without sending posts (Codex finding on PR 721)', async () => {
    const draft = await makeLocked()
    const res = await call(`/drafts/${draft.id}`, { method: 'PATCH', body: { title: null } })
    expect(res.status).toBe(200)
    expect((await res.json()).draft.title).toBeNull()
    expect((await stored(draft.id)).title).toBe('')
    // Any other caller: title null is a plain value, a 400, and the stored title stays as it is.
    expect((await asToken(`/drafts/${draft.id}`, { method: 'PATCH', body: { title: null } })).status).toBe(400)
    expect((await stored(draft.id)).title).toBe('')
  })

  it('locked post ids are short and safe, unique, and image entries are { url } with an https address', async () => {
    const id = randomUUID()
    const one = await sealedPost(id, 'p1', 'x')
    const bad = [
      [{ ...one, id: 'has space' }],
      [{ ...one, id: 'x'.repeat(65) }],
      [{ ...one, id: 'a|b' }],
      [one, { ...one }],
      [{ ...one, images: [{ url: 'http://example.com/a.png' }] }],
      [{ ...one, images: [{ url: 'https://example.com/a.png', alt: 'plain words' }] }],
      [{ ...one, images: ['https://example.com/a.png'] }],
      [{ ...one, images: Array.from({ length: 5 }, () => ({ url: 'https://example.com/a.png' })) }]
    ]
    for (const posts of bad) expect((await call('/drafts', { method: 'POST', body: { locked: true, id, posts } })).status, JSON.stringify(posts).slice(0, 80)).toBe(400)
    expect((await call('/drafts', { method: 'POST', body: { locked: true, id, posts: [{ ...one, images: [{ url: 'https://example.com/a.png' }] }] } })).status).toBe(201)
  })

  it('a token sending title null on a normal draft gets the old 400, not a locked-draft 403', async () => {
    const normal = await db.insertDraft(carol.id, { title: 'Normal', posts: [{ id: 'p1', text: 'plain', images: [], embeddedTweet: null }] })
    const res = await asToken(`/drafts/${normal.id}`, { method: 'PATCH', body: { title: null } })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/title must be a string/)
  })

  it('a ciphertext on a normal draft is 400, and a sealed write from an API token is 403', async () => {
    const normal = await db.insertDraft(carol.id, { title: 'Normal', posts: [{ id: 'p1', text: 'plain', images: [], embeddedTweet: null }] })
    const post = await sealedPost(normal.id, 'p1', 'x')
    expect((await call(`/drafts/${normal.id}`, { method: 'PATCH', body: { posts: [post] } })).status).toBe(400)
    expect((await call(`/drafts/${normal.id}`, { method: 'PATCH', body: { title: post.sealed } })).status).toBe(400)
    expect((await call('/drafts', { method: 'POST', body: { posts: [post] } })).status).toBe(400)
    const locked = await makeLocked()
    expect((await asToken(`/drafts/${locked.id}`, { method: 'PATCH', body: { posts: [await sealedPost(locked.id, 'p1', 'y')] } })).status).toBe(403)
    expect((await asToken(`/drafts/${locked.id}`, { method: 'PATCH', body: { posts: [{ id: 'p1', text: 'plain' }] } })).status).toBe(400)
  })

  it('the browser saves sealed posts; the same ciphertext again is a no-op, a new seal of the same text a new version', async () => {
    const draft = await makeLocked()
    const row = await stored(draft.id)
    const edited = await sealedPost(draft.id, 'p2', 'second, edited')
    const posts = [row.posts[0], { id: 'p2', sealed: edited.sealed, xlen: edited.xlen }, row.posts[2]]
    const saved = await call(`/drafts/${draft.id}`, { method: 'PATCH', body: { posts }, headers: { 'if-match': '"1"' } })
    expect(saved.status).toBe(200)
    const after = await stored(draft.id)
    expect(after.version).toBe(2)
    expect(after.posts[1].images).toEqual([]) // kept from the stored post
    expect((await openPost(draft.id, after.posts[1])).text).toBe('second, edited')
    const replay = await call(`/drafts/${draft.id}`, { method: 'PATCH', body: { posts } })
    expect(replay.status).toBe(200)
    expect((await stored(draft.id)).version).toBe(2)
    const resealed = await sealedPost(draft.id, 'p2', 'second, edited')
    await call(`/drafts/${draft.id}`, { method: 'PATCH', body: { posts: [row.posts[0], resealed, row.posts[2]] } })
    expect((await stored(draft.id)).version).toBe(3)
  })
})

describe('reading a locked draft', () => {
  it('the browser gets the sealed form; an API token and an AI app get the structure only', async () => {
    const draft = await makeLocked()
    const browser = (await (await call(`/drafts/${draft.id}`)).json()).draft
    expect(isSealed(browser.title)).toBe(true)
    expect(browser.posts[0]).toMatchObject({ id: 'p1', xlen: 17 })
    const res = await asToken(`/drafts/${draft.id}`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.draft).toEqual({
      id: draft.id, user_id: carol.id, locked: true, message: LOCKED_MESSAGE, is_published: false, published_at: null,
      created_at: expect.any(String), updated_at: expect.any(String), version: 1, post_count: 3,
      posts: [{ id: 'p1', index: 1, x_length: 17, image_count: 0 }, { id: 'p2', index: 2, x_length: 18, image_count: 0 }, { id: 'p3', index: 3, x_length: 17, image_count: 0 }]
    })
    const list = await (await asToken('/drafts?published=false')).json()
    const listed = list.drafts.find((d) => d.id === draft.id)
    expect(listed.title).toBeUndefined()
    expect(JSON.stringify(list)).not.toContain(browser.posts[0].sealed.c)
    const summary = (await (await asToken('/drafts?published=false&view=summary')).json()).drafts.find((d) => d.id === draft.id)
    expect(summary).toMatchObject({ locked: true, post_count: 3, total_chars: 52 })
    const outline = (await (await asToken(`/drafts/${draft.id}/outline`)).json()).draft
    expect(outline.posts.map((p) => [p.chars, p.preview])).toEqual([[17, ''], [18, ''], [17, '']])
  })

  it('MCP get_draft, list_drafts and get_draft_outline show no title, no text and no ciphertext', async () => {
    const draft = await makeLocked()
    const row = await stored(draft.id)
    for (const [name, args] of [['get_draft', { id: draft.id }], ['get_draft_outline', { id: draft.id }], ['list_drafts', { detail: 'full' }], ['list_drafts', {}]]) {
      const result = await tool(name, args)
      const text = JSON.stringify(result)
      expect(text, name).not.toContain(row.posts[0].sealed.c.slice(0, 20))
      expect(text, name).not.toContain(JSON.parse(row.title).c.slice(0, 20))
    }
    expect(JSON.stringify(await tool('get_draft', { id: draft.id }))).toContain(LOCKED_MESSAGE)
    expect(LOCKED_MESSAGE).toContain('הטיוטה הזאת נעולה') // the Hebrew half (client matrix, Hebrew row)
    // get_revision has no diff for a locked draft (Codex finding on PR 721): its text says the draft is locked.
    for (const against of [undefined, 'current']) {
      const result = await tool('get_revision', { id: draft.id, revision: 1, ...(against ? { against } : {}) })
      expect(result.isError, against).toBeFalsy()
      expect(result.content.map((part) => part.text).join('\n')).toContain(LOCKED_MESSAGE)
      expect(JSON.stringify(result)).not.toContain(row.posts[0].sealed.c.slice(0, 20))
    }
  })

  it('duplicate (REST and MCP), export and share links answer 409', async () => {
    const draft = await makeLocked()
    expect((await asToken(`/drafts/${draft.id}/duplicate`, { method: 'POST' })).status).toBe(409)
    expect((await call(`/drafts/${draft.id}/duplicate`, { method: 'POST' })).status).toBe(409)
    expect((await tool('duplicate_draft', { id: draft.id })).isError).toBe(true)
    expect((await call(`/drafts/${draft.id}/export?format=text`)).status).toBe(409)
    expect((await call(`/drafts/${draft.id}/share-tokens`, { method: 'POST', body: {} })).status).toBe(409)
    expect((await call(`/drafts/${randomUUID()}/share-tokens`, { method: 'POST', body: {} })).status).toBe(404)
    // PR B: the browser still adds no plain post to a locked draft (an AI app's text is sealed: tests/api/sealed-writes.test.js).
    expect((await call(`/drafts/${draft.id}/posts`, { method: 'POST', body: { text: 'plain' } })).status).toBe(409)
    expect((await stored(draft.id)).version).toBe(1)
  })

  it('no plain image file is stored for a locked draft: POST /images (REST and the MCP bytes path) and upload links are 409', async () => {
    const draft = await makeLocked()
    putBlob.mockClear()
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const upload = await route(apiRequest(`/api/images?draftId=${draft.id}`, { method: 'POST', cookie: carolCookie, headers: { 'content-type': 'image/png' }, body: Buffer.from(png, 'base64') }))
    expect(upload.status).toBe(409)
    // The tool takes draftId (not id). Both calls must reach the locked check, not stop at a missing argument.
    for (const args of [{ draftId: draft.id, data: png, mime: 'image/png' }, { draftId: draft.id, postId: 'p1', data: png, mime: 'image/png' }]) {
      const result = await tool('add_image_from_url', args)
      expect(result.isError, JSON.stringify(args).slice(0, 60)).toBe(true)
      expect(result.content.map((part) => part.text).join('\n')).toContain('This draft is locked')
    }
    // An image from a URL is sealed before it is stored (PR B): tests/api/sealed-writes.test.js.
    expect((await call(`/drafts/${draft.id}/posts/p1/upload-links`, { method: 'POST' })).status).toBe(409)
    expect(putBlob).not.toHaveBeenCalled()
    expect((await stored(draft.id)).version).toBe(1)
  })

  it('#398: the browser uploads a file it sealed, with its file id; the server stores those bytes as they came', async () => {
    const draft = await makeLocked()
    putBlob.mockReset()
    putBlob.mockImplementation(async (pathname) => ({ url: `https://store.private.blob.vercel-storage.com/${pathname}-Ab12.sealed` }))
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const fileId = randomUUID()
    const sealed = await sealBytes(key.pub, postImageInfo(draft.id, 'p1', fileId), png)
    const upload = (bytes, { id = fileId, cookie = carolCookie, headers = {} } = {}) =>
      route(apiRequest(`/api/images?draftId=${draft.id}&fileId=${id}`, { method: 'POST', cookie, headers: { 'content-type': 'application/octet-stream', ...headers }, body: Buffer.from(bytes) }))
    const res = await upload(sealed)
    expect(res.status).toBe(201)
    expect((await res.json()).url).toContain(`/${draft.id}/${fileId}.sealed`)
    expect(putBlob).toHaveBeenCalledTimes(1)
    const [pathname, body, options] = putBlob.mock.calls[0]
    expect(pathname).toBe(`drafts/${carol.id}/${draft.id}/${fileId}.sealed`)
    expect(options.contentType).toBe('application/octet-stream')
    expect(Buffer.from(body).equals(Buffer.from(sealed))).toBe(true)
    expect(await openBytes(key.priv, postImageInfo(draft.id, 'p1', fileId), new Uint8Array(body))).toEqual(new Uint8Array(png))
    // A plain image, a bad file id, an API token and a file id on a normal draft are refused; nothing more is stored.
    expect((await upload(png)).status).toBe(400)
    expect((await upload(sealed, { id: 'not-a-uuid' })).status).toBe(400)
    expect((await upload(sealed, { cookie: null, headers: { authorization: `Bearer ${carolToken}` } })).status).toBe(409)
    const normal = (await (await call('/drafts', { method: 'POST', body: { title: 't', posts: [{ id: 'n1', text: 'x', images: [] }] } })).json()).draft
    const onNormal = await route(apiRequest(`/api/images?draftId=${normal.id}&fileId=${fileId}`, { method: 'POST', cookie: carolCookie, headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from(sealed) }))
    expect(onNormal.status).toBe(400)
    expect(putBlob).toHaveBeenCalledTimes(1)
    putBlob.mockReset()
  })

  it('#398: a revision read by the browser names the revision its diff starts from; other callers get none', async () => {
    const draft = await makeLocked()
    await ageRevisions(draft.id)
    expect((await call(`/drafts/${draft.id}`, { method: 'PATCH', body: { posts: [await sealedPost(draft.id, 'p1', 'changed')] } })).status).toBe(200)
    const browser = await (await call(`/drafts/${draft.id}/revisions/2`)).json()
    expect(browser).toMatchObject({ against: 1, diff: null })
    expect(isSealed(browser.state.posts[0].sealed)).toBe(true)
    expect((await (await call(`/drafts/${draft.id}/revisions/2?against=current`)).json()).against).toBeNull()
    expect((await (await asToken(`/drafts/${draft.id}/revisions/2`)).json()).against).toBeNull()
  })

  it('a share link made before the draft was locked answers as gone', async () => {
    const draft = await makeLocked()
    const { rows } = await db.pg.query("insert into share_tokens (draft_id, created_by, one_time, expires_at) values ($1, $2, false, now() + interval '1 hour') returning token", [draft.id, carol.id])
    const res = await route(apiRequest(`/api/share/${rows[0].token}`))
    expect(res.status).toBe(410)
    expect(await res.text()).not.toContain(JSON.parse((await stored(draft.id)).title).c.slice(0, 20))
  })
})

describe('working on ciphertext', () => {
  it('move_post and remove_post by an AI app move whole posts; each still opens', async () => {
    const draft = await makeLocked()
    expect((await tool('move_post', { id: draft.id, post_id: 'p3', position: 1 })).isError).toBeFalsy()
    expect((await tool('remove_post', { id: draft.id, post_id: 'p2' })).isError).toBeFalsy()
    const row = await stored(draft.id)
    expect(row.posts.map((post) => post.id)).toEqual(['p3', 'p1'])
    expect(await Promise.all(row.posts.map(async (post) => (await openPost(draft.id, post)).text))).toEqual(['third locked post', 'first locked post'])
  })

  it('revisions keep the ciphertext; an AI app restores one and the restored posts open', async () => {
    const draft = await makeLocked()
    const original = await stored(draft.id)
    await ageRevisions(draft.id)
    await call(`/drafts/${draft.id}`, { method: 'PATCH', body: { posts: [await sealedPost(draft.id, 'p1', 'only post now')] } })
    const list = (await (await asToken(`/drafts/${draft.id}/revisions`)).json()).revisions
    expect(list.map((rev) => rev.seq)).toEqual([2, 1])
    const asApp = (await (await asToken(`/drafts/${draft.id}/revisions/1`)).json())
    expect(asApp.diff).toBeNull()
    expect(asApp.state).toEqual({ title: null, posts: [1, 2, 3].map((index) => expect.objectContaining({ id: `p${index}`, index })) })
    const asBrowser = (await (await call(`/drafts/${draft.id}/revisions/1`)).json())
    expect(isSealed(asBrowser.state.title)).toBe(true)
    expect(asBrowser.state.posts[0].sealed).toEqual(original.posts[0].sealed)
    const restored = await asToken(`/drafts/${draft.id}/revisions/1/restore`, { method: 'POST' })
    expect(restored.status).toBe(200)
    expect((await restored.json()).draft).toMatchObject({ locked: true, post_count: 3 })
    const row = await stored(draft.id)
    expect(row.title).toBe(original.title)
    expect((await openPost(draft.id, row.posts[2])).text).toBe('third locked post')
    const { rows } = await db.pg.query('select body from draft_post_versions where draft_id = $1', [draft.id])
    expect(JSON.stringify(rows)).not.toContain('locked post')
  })

  it('a revision that is not in the locked format is not restored into a locked draft (409)', async () => {
    const draft = await makeLocked()
    // A plain body in revision 1, as a row written before the draft was locked would be (a later step locks existing drafts).
    await db.pg.query("update draft_post_versions set body = $2::jsonb where draft_id = $1 and seq = 1 and body->>'id' = 'p1'", [draft.id, JSON.stringify({ id: 'p1', text: 'plain', images: [] })])
    await ageRevisions(draft.id)
    await call(`/drafts/${draft.id}`, { method: 'PATCH', body: { posts: [await sealedPost(draft.id, 'p1', 'changed')] } })
    expect((await asToken(`/drafts/${draft.id}/revisions/1/restore`, { method: 'POST' })).status).toBe(409)
  })

  it('publish and delete work on ciphertext; the AI app sees the structure', async () => {
    const draft = await makeLocked()
    const published = await tool('publish_draft', { id: draft.id })
    expect(published.isError).toBeFalsy()
    const row = await stored(draft.id)
    expect(row.is_published).toBe(true)
    expect((await openPost(draft.id, row.posts[0])).text).toBe('first locked post')
    expect((await tool('delete_draft', { id: draft.id })).isError).toBeFalsy()
    expect(await stored(draft.id)).toBeUndefined()
  })
})
