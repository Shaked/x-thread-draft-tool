// @vitest-environment node
// #394 (E273 task H16, PR B): sealed writes. An AI app or an API token sends plain text for a locked draft; the server seals
// it at once to the user's public key (src/utils/sealedBox.js) and stores only the sealed form. The test keeps the private
// key, as the browser does, and opens what the server stored. Images from a URL are sealed before they are stored. Fake data.
import { randomUUID } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://blob.test/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false })),
  getPrivateBlob: vi.fn(async () => null),
  privateBlobExists: vi.fn(async () => false)
}))
vi.mock('../../server/remote-image.js', () => ({
  fetchRemoteImage: vi.fn(async () => ({ bytes: (await import('./helpers/images.js')).makePng() }))
}))

import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { createApiToken } from '../../server/tokens.js'
import { putBlob } from '../../server/blob.js'
import { fetchRemoteImage } from '../../server/remote-image.js'
import { prepareImage } from '../../server/image-safety.js'
import { imageInfo, openBytes, openJson, postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { xLength } from '../../src/utils/xLength.js'
import { makePng } from './helpers/images.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
let db
let carol
let dave
let carolCookie
let carolToken
let daveToken
let carolMcp
let key // carol's key pair: the private key stays in the test, as it stays in the browser

beforeAll(async () => {
  db = await setupTestDb()
  await db.reset()
  carol = await db.insertUser({ github_id: 3, login: 'carol' })
  dave = await db.insertUser({ github_id: 4, login: 'dave' })
  carolCookie = await db.cookieFor(carol)
  carolToken = (await createApiToken(carol.id, { name: 't', expiresInDays: 1, via: 'web' })).token
  daveToken = (await createApiToken(dave.id, { name: 't', expiresInDays: 1, via: 'web' })).token
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_sealed_test', 'registered', 'Test') on conflict do nothing")
  const { rows } = await db.pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_sealed_test', 'drafts', $2) returning id", [carol.id, MCP])
  carolMcp = (await issuePair(rows[0].id)).access_token
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  key = { pub: { kty: 'EC', crv: 'P-256', x, y }, priv: pair.privateKey }
  await db.pg.query(
    "insert into user_keys (user_id, public_key, wrapped_private, wrapped_private_recovery, salt, iterations) values ($1, $2::jsonb, $3, $3, $4, 600000)",
    [carol.id, JSON.stringify(key.pub), 'W'.repeat(60), 'S'.repeat(22)]
  )
})

beforeEach(() => {
  putBlob.mockClear()
  fetchRemoteImage.mockClear()
})

const call = (path, { method = 'GET', body, cookie = carolCookie, headers = {} } = {}) => route(apiRequest(`/api${path}`, { method, body, cookie, headers }))
const asToken = (path, init = {}, token = carolToken) => call(path, { ...init, cookie: null, headers: { authorization: `Bearer ${token}`, ...init.headers } })
async function tool(name, args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${carolMcp}` }
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  return (await (await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) }))).json()).result
}
const stored = async (id) => (await db.pg.query('select title, posts, version, locked from drafts where id = $1', [id])).rows[0]
const openPost = (draftId, post) => openJson(key.priv, postInfo(draftId, post.id), post.sealed)
const openTitle = (draftId, title) => openJson(key.priv, titleInfo(draftId), JSON.parse(title))
const LONG = 'x'.repeat(300)

/** A locked draft made by an API token: plain text in, sealed rows out. */
async function tokenDraft(texts = ['first app post', 'second app post'], title = 'App title') {
  const res = await asToken('/drafts', { method: 'POST', body: { locked: true, title, posts: texts.map((text, i) => ({ id: `p${i + 1}`, text })) } })
  expect(res.status).toBe(201)
  return (await res.json()).draft
}

describe('sealed writes of text (REST tokens and AI apps)', () => {
  it('a token creates a locked draft: the stored title and posts are sealed, open with the key, and keep no plain text', async () => {
    const res = await asToken('/drafts', {
      method: 'POST',
      body: { locked: true, title: 'Secret plan', posts: [{ id: 'a', text: 'first secret 😀', embeddedTweet: 'https://x.com/someone/status/1' }, { id: 'b', text: 'second' }] }
    })
    expect(res.status).toBe(201)
    const { draft } = await res.json()
    expect(draft).toMatchObject({ locked: true, post_count: 2 })
    expect(JSON.stringify(draft)).not.toMatch(/secret|Secret|second/) // the token's answer is the structure
    const row = await stored(draft.id)
    expect(row.locked).toBe(true)
    expect(JSON.stringify(row)).not.toMatch(/secret|Secret|second|someone/)
    expect(await openTitle(draft.id, row.title)).toBe('Secret plan')
    expect(row.posts.map((post) => Object.keys(post).sort())).toEqual([['id', 'images', 'sealed', 'xlen'], ['id', 'images', 'sealed', 'xlen']])
    expect(await openPost(draft.id, row.posts[0])).toEqual({ text: 'first secret 😀', embeddedTweet: 'https://x.com/someone/status/1' })
    expect(await openPost(draft.id, row.posts[1])).toEqual({ text: 'second', embeddedTweet: null })
    expect(row.posts[0].xlen).toBe(xLength('first secret 😀'))
    // Bound to its place: post a does not open as post b (HKDF info).
    await expect(openJson(key.priv, postInfo(draft.id, 'b'), row.posts[0].sealed)).rejects.toThrow()
  })

  it('MCP create_draft with locked: true seals; no title is stored as no title; the answer has no text', async () => {
    const result = await tool('create_draft', { locked: true, posts: [{ text: 'mcp secret one' }, { text: 'mcp secret two' }] })
    expect(result.isError).toBeFalsy()
    expect(JSON.stringify(result)).not.toContain('mcp secret')
    const id = result.structuredContent.draft.id
    const row = await stored(id)
    expect(row.title).toBe('')
    expect((await Promise.all(row.posts.map((post) => openPost(id, post)))).map((value) => value.text)).toEqual(['mcp secret one', 'mcp secret two'])
  })

  it('no key is 409 and nothing is stored; images, an id or a ciphertext from an app are 400', async () => {
    const before = (await db.pg.query('select count(*)::int as n from drafts')).rows[0].n
    expect((await asToken('/drafts', { method: 'POST', body: { locked: true, posts: [{ id: 'a', text: 'dave text' }] } }, daveToken)).status).toBe(409)
    const bad = [
      { locked: true, posts: [{ id: 'a', text: 't', images: [{ url: 'https://example.com/a.png' }] }] },
      { locked: true, id: randomUUID(), posts: [{ id: 'a', text: 't' }] },
      { locked: true, posts: [{ id: 'a', sealed: await sealJson(key.pub, postInfo(randomUUID(), 'a'), { text: 't', embeddedTweet: null }), xlen: 1 }] },
      { locked: true, posts: [{ id: 'a', text: 't' }, { id: 'a', text: 'u' }] }
    ]
    for (const body of bad) expect((await asToken('/drafts', { method: 'POST', body })).status, JSON.stringify(body).slice(0, 80)).toBe(400)
    expect((await db.pg.query('select count(*)::int as n from drafts')).rows[0].n).toBe(before)
  })

  it('update_post replaces the whole post with a new seal; images stay; embeddedTweet alone is refused', async () => {
    const draft = await tokenDraft()
    await db.pg.query(`update drafts set posts = jsonb_set(posts, '{0,images}', '[{"url":"https://blob.test/kept.png"}]') where id = $1`, [draft.id])
    const result = await tool('update_post', { id: draft.id, post_id: 'p1', text: 'replaced secret', embeddedTweet: 'https://x.com/a/status/2' })
    expect(result.isError).toBeFalsy()
    expect(JSON.stringify(result)).not.toContain('replaced secret')
    const row = await stored(draft.id)
    expect(row.version).toBe(draft.version + 1)
    expect(await openPost(draft.id, row.posts[0])).toEqual({ text: 'replaced secret', embeddedTweet: 'https://x.com/a/status/2' })
    expect(row.posts[0].images).toEqual([{ url: 'https://blob.test/kept.png' }])
    expect(await openPost(draft.id, row.posts[1])).toEqual({ text: 'second app post', embeddedTweet: null })
    // The server cannot read the old text, so a change of the embed alone would lose it: 400, nothing written.
    expect((await tool('update_post', { id: draft.id, post_id: 'p1', embeddedTweet: null })).isError).toBe(true)
    expect((await asToken(`/drafts/${draft.id}/posts/nope`, { method: 'PATCH', body: { text: 'x' } })).status).toBe(404)
    expect((await stored(draft.id)).version).toBe(row.version)
  })

  it('a stale version is a 412 with no write; the same text sealed again makes one more version (accepted)', async () => {
    const draft = await tokenDraft()
    const stale = await asToken(`/drafts/${draft.id}/posts/p1`, { method: 'PATCH', body: { text: 'new' }, headers: { 'if-match': '"99"' } })
    expect(stale.status).toBe(412)
    expect(JSON.stringify(await stale.json())).not.toContain('first app post')
    expect((await stored(draft.id)).version).toBe(draft.version)
    for (let i = 0; i < 2; i++) expect((await asToken(`/drafts/${draft.id}/posts/p1`, { method: 'PATCH', body: { text: 'same' } })).status).toBe(200)
    expect((await stored(draft.id)).version).toBe(draft.version + 2)
  })

  it('the long-post rule (#719, #661) runs on the plain text before sealing', async () => {
    const draft = await tokenDraft()
    const refused = await tool('update_post', { id: draft.id, post_id: 'p1', text: LONG })
    expect(refused.isError).toBe(true)
    expect(refused.content[0].text).toContain('allow_long')
    expect((await asToken(`/drafts/${draft.id}/posts`, { method: 'POST', body: { text: LONG } })).status).toBe(400)
    expect((await asToken('/drafts', { method: 'POST', body: { locked: true, posts: [{ id: 'a', text: LONG }] } })).status).toBe(400)
    expect((await stored(draft.id)).version).toBe(draft.version)
    expect((await tool('update_post', { id: draft.id, post_id: 'p1', text: LONG, allow_long: true })).isError).toBeFalsy()
    const row = await stored(draft.id)
    expect(row.posts[0].xlen).toBe(300)
    expect((await openPost(draft.id, row.posts[0])).text).toBe(LONG)
    // A post already over 280 may be edited without allow_long to a text that is not longer (checked against xlen).
    expect((await tool('update_post', { id: draft.id, post_id: 'p1', text: 'y'.repeat(290) })).isError).toBeFalsy()
    expect((await tool('update_post', { id: draft.id, post_id: 'p1', text: 'y'.repeat(295) })).isError).toBe(true)
  })

  it('add_post seals a new post at its place; a post_id that exists is a 409 (the text cannot be compared)', async () => {
    const draft = await tokenDraft()
    const result = await tool('add_post', { id: draft.id, text: 'added secret', after_post_id: 'p1', post_id: 'mid' })
    expect(result.isError).toBeFalsy()
    expect(JSON.stringify(result)).not.toContain('added secret')
    const row = await stored(draft.id)
    expect(row.posts.map((post) => post.id)).toEqual(['p1', 'mid', 'p2'])
    expect(await openPost(draft.id, row.posts[1])).toEqual({ text: 'added secret', embeddedTweet: null })
    const again = await tool('add_post', { id: draft.id, text: 'added secret', post_id: 'mid' })
    expect(again.isError).toBe(true)
    expect(again.content[0].text).toContain('cannot be compared')
    expect((await asToken(`/drafts/${draft.id}/posts`, { method: 'POST', body: { text: 'z', post_id: 'q'.repeat(65) } })).status).toBe(400)
    expect((await stored(draft.id)).version).toBe(row.version)
  })

  it('update_draft (and PATCH /drafts/:id) seal a title; posts there are 400; an empty title is no title', async () => {
    const draft = await tokenDraft()
    expect((await tool('update_draft', { id: draft.id, title: 'New secret title' })).isError).toBeFalsy()
    let row = await stored(draft.id)
    expect(await openTitle(draft.id, row.title)).toBe('New secret title')
    expect(row.title).not.toContain('New secret')
    expect((await asToken(`/drafts/${draft.id}`, { method: 'PATCH', body: { posts: [{ id: 'p1', text: 'plain' }] } })).status).toBe(400)
    expect((await asToken(`/drafts/${draft.id}`, { method: 'PATCH', body: { title: 'x', posts: [] } })).status).toBe(400)
    expect((await asToken(`/drafts/${draft.id}`, { method: 'PATCH', body: { title: 'y' }, headers: { 'if-match': '"99"' } })).status).toBe(412)
    expect((await asToken(`/drafts/${draft.id}`, { method: 'PATCH', body: { title: '' } })).status).toBe(200)
    row = await stored(draft.id)
    expect(row.title).toBe('')
  })

  it('a draft id sent in upper case still seals to the stored id, so the browser can open it', async () => {
    const draft = await tokenDraft()
    const upper = draft.id.toUpperCase()
    expect((await asToken(`/drafts/${upper}`, { method: 'PATCH', body: { title: 'Upper title' } })).status).toBe(200)
    expect((await asToken(`/drafts/${upper}/posts/p1`, { method: 'PATCH', body: { text: 'upper post' } })).status).toBe(200)
    expect((await asToken(`/drafts/${upper}/posts`, { method: 'POST', body: { text: 'upper add', post_id: 'up' } })).status).toBe(200)
    const row = await stored(draft.id)
    expect(await openTitle(draft.id, row.title)).toBe('Upper title')
    expect((await openPost(draft.id, row.posts[0])).text).toBe('upper post')
    expect((await openPost(draft.id, row.posts[2])).text).toBe('upper add')
    expect((await asToken('/images/from-url', { method: 'POST', body: { draftId: upper, url: 'https://example.com/u.png' } })).status).toBe(201)
    const [pathname, bytes] = putBlob.mock.calls[0]
    expect(pathname).toContain(`/${draft.id}/`)
    expect(await openBytes(key.priv, imageInfo(draft.id, pathname.split('/').pop().split('.')[0]), bytes)).toEqual(prepareImage(makePng()).bytes)
  })

  it('the browser still sends ciphertext only: plain text from a session on a locked draft stays 400 (PR A rule)', async () => {
    const draft = await tokenDraft()
    expect((await call(`/drafts/${draft.id}/posts/p1`, { method: 'PATCH', body: { text: 'plain' } })).status).toBe(400)
    expect((await call(`/drafts/${draft.id}`, { method: 'PATCH', body: { title: 'plain' } })).status).toBe(400)
    expect((await call(`/drafts/${draft.id}/posts`, { method: 'POST', body: { text: 'plain' } })).status).toBe(409)
    expect((await stored(draft.id)).version).toBe(draft.version)
  })

  it('reads by a token or an AI app stay structure only after sealed writes', async () => {
    const draft = await tokenDraft(['read me not'])
    const res = await asToken(`/drafts/${draft.id}`)
    const body = await res.json()
    expect(body.draft.posts).toEqual([{ id: 'p1', index: 1, x_length: xLength('read me not'), image_count: 0 }])
    const got = await tool('get_draft', { id: draft.id })
    expect(JSON.stringify(got)).not.toContain('read me not')
    expect(JSON.stringify(got)).not.toContain((await stored(draft.id)).posts[0].sealed.c.slice(0, 20))
  })
})

describe('sealed images from a URL', () => {
  const plainPng = () => prepareImage(makePng()).bytes
  const fileIdOf = (pathname) => pathname.split('/').pop().split('.')[0]

  it('POST /images/from-url on a locked draft stores only a sealed file that opens with the key', async () => {
    const draft = await tokenDraft()
    const res = await asToken('/images/from-url', { method: 'POST', body: { draftId: draft.id, url: 'https://example.com/a.png' } })
    expect(res.status).toBe(201)
    expect(putBlob).toHaveBeenCalledTimes(1)
    const [pathname, bytes, options] = putBlob.mock.calls[0]
    expect(pathname).toMatch(new RegExp(`^drafts/${carol.id}/${draft.id}/[0-9a-f-]{36}\\.sealed$`))
    expect(options.contentType).toBe('application/octet-stream')
    expect(Buffer.from(bytes).includes(Buffer.from(plainPng().slice(0, 16)))).toBe(false) // no plain image bytes
    expect(await openBytes(key.priv, imageInfo(draft.id, fileIdOf(pathname)), bytes)).toEqual(plainPng())
    // Bound to its place: the file does not open for another draft.
    await expect(openBytes(key.priv, imageInfo(randomUUID(), fileIdOf(pathname)), bytes)).rejects.toThrow()
  })

  it('add_image_from_url with postId adds the sealed file to the post; the image url stays plain', async () => {
    const draft = await tokenDraft()
    const result = await tool('add_image_from_url', { draftId: draft.id, postId: 'p2', url: 'https://example.com/b.png' })
    expect(result.isError).toBeFalsy()
    const [pathname, bytes] = putBlob.mock.calls[0]
    expect(pathname.endsWith('.sealed')).toBe(true)
    const row = await stored(draft.id)
    expect(row.posts[1].images).toEqual([{ url: `https://blob.test/${pathname}` }])
    expect(await openBytes(key.priv, imageInfo(draft.id, fileIdOf(pathname)), bytes)).toEqual(plainPng())
    expect(JSON.stringify(row)).not.toContain('example.com') // the source URL is stored nowhere
  })

  it('a normal draft still stores the plain file; no key is a 409 before anything is fetched', async () => {
    const normal = await db.insertDraft(carol.id)
    expect((await asToken('/images/from-url', { method: 'POST', body: { draftId: normal.id, url: 'https://example.com/c.png' } })).status).toBe(201)
    expect(putBlob.mock.calls[0][0].endsWith('.png')).toBe(true)
    expect(putBlob.mock.calls[0][1]).toEqual(plainPng())
    putBlob.mockClear()
    fetchRemoteImage.mockClear()
    const locked = await tokenDraft()
    await db.pg.query('update drafts set user_id = $1 where id = $2', [dave.id, locked.id]) // a locked draft of a user with no key
    expect((await asToken('/images/from-url', { method: 'POST', body: { draftId: locked.id, url: 'https://example.com/d.png' } }, daveToken)).status).toBe(409)
    expect((await asToken(`/drafts/${locked.id}/images`, { method: 'POST', body: { url: 'https://example.com/d.png', post_id: 'p1' } }, daveToken)).status).toBe(409)
    expect(fetchRemoteImage).not.toHaveBeenCalled()
    expect(putBlob).not.toHaveBeenCalled()
  })
})

describe('limits and refusals of sealed writes (fix round 1 of PR 722)', () => {
  it('a sealed create takes at most 200 posts (each costs one key agreement)', async () => {
    const posts = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, text: 't' }))
    const before = (await db.pg.query('select count(*)::int as n from drafts')).rows[0].n
    const res = await asToken('/drafts', { method: 'POST', body: { locked: true, posts: posts(201) } })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('at most 200 posts')
    expect((await db.pg.query('select count(*)::int as n from drafts')).rows[0].n).toBe(before)
    expect((await asToken('/drafts', { method: 'POST', body: { locked: true, posts: posts(200) } })).status).toBe(201)
  })

  it('the browser: an image from a URL is sealed for it too; adding one into a locked post is 409 (it writes its posts sealed)', async () => {
    const draft = await tokenDraft()
    expect((await call('/images/from-url', { method: 'POST', body: { draftId: draft.id, url: 'https://example.com/e.png' } })).status).toBe(201)
    expect(putBlob.mock.calls[0][0].endsWith('.sealed')).toBe(true)
    putBlob.mockClear()
    const res = await call(`/drafts/${draft.id}/images`, { method: 'POST', body: { url: 'https://example.com/e.png', post_id: 'p1' } })
    expect(res.status).toBe(409)
    expect(putBlob).not.toHaveBeenCalled()
    expect((await stored(draft.id)).version).toBe(draft.version)
  })

  it('a stored public key that is not a valid key is a 409 with nothing stored, for text and for an image', async () => {
    const draft = await tokenDraft()
    await db.pg.query(`update user_keys set public_key = '{"kty":"EC","crv":"P-256","x":"AAAA","y":"BBBB"}'::jsonb where user_id = $1`, [carol.id])
    try {
      for (const [path, init] of [
        [`/drafts/${draft.id}/posts/p1`, { method: 'PATCH', body: { text: 'x' } }],
        [`/drafts/${draft.id}`, { method: 'PATCH', body: { title: 'x' } }],
        [`/drafts/${draft.id}/posts`, { method: 'POST', body: { text: 'x' } }],
        ['/images/from-url', { method: 'POST', body: { draftId: draft.id, url: 'https://example.com/f.png' } }]
      ]) expect((await asToken(path, init)).status, path).toBe(409)
      expect(putBlob).not.toHaveBeenCalled()
      expect((await stored(draft.id)).version).toBe(draft.version)
    } finally {
      await db.pg.query('update user_keys set public_key = $2::jsonb where user_id = $1', [carol.id, JSON.stringify(key.pub)])
    }
  })
})

describe('a user with a key still writes normal drafts in plain text (fix round 1 of PR 722)', () => {
  it('update_post and update_draft (title) on a normal draft of a user with a key: plain, not sealed', async () => {
    const normal = await db.insertDraft(carol.id, { title: 'Plain title', posts: [{ id: 'p1', text: 'plain one', images: [], embeddedTweet: null }] })
    expect((await tool('update_post', { id: normal.id, post_id: 'p1', text: 'plain two' })).isError).toBeFalsy()
    expect((await tool('update_draft', { id: normal.id, title: 'Plain title 2' })).isError).toBeFalsy()
    expect((await asToken(`/drafts/${normal.id}/posts/p1`, { method: 'PATCH', body: { text: 'plain three' } })).status).toBe(200)
    expect((await asToken(`/drafts/${normal.id}`, { method: 'PATCH', body: { title: 'Plain title 3' } })).status).toBe(200)
    const read = await (await asToken(`/drafts/${normal.id}`)).json()
    expect(read.draft).toMatchObject({ title: 'Plain title 3', posts: [{ id: 'p1', text: 'plain three' }] })
    expect((await stored(normal.id)).locked).toBe(false)
  })
})
