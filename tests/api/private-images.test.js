// @vitest-environment node
// #387 (E273 Task H12): new uploads are private; GET /images/:uid/:draft/:file serves only the owner or a live signed link.
import { decodeJwt } from 'jose'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { deleteBlobUrls, listBlobPrefix, privateBlobExists, putBlob, removeBlobPrefix, setBlobImpl } from '../../server/blob.js'
import { isOwnedBlobUrl } from '../../server/draft-images.js'
import { LINK_SECONDS, signedImageUrl, verifyLink } from '../../server/image-links.js'
import { sealViewAs } from '../../server/admin/view-as.js'
import { callTool } from '../../server/mcp/tools.js'
import { route } from '../../server/router.js'
import { usedImageUrls } from '../../server/routes/drafts.js'
import { query } from '../../server/db.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'
import { makePng } from './helpers/images.js'

const PRIV = 'https://store1.private.blob.vercel-storage.com/'
const PUB = 'https://store2.public.blob.vercel-storage.com/'
const store = { private: new Map(), public: new Map(), puts: [], dels: [], heads: [], gets: [] }
const keyOf = (url) => (url.startsWith(PRIV) ? url.slice(PRIV.length) : url.startsWith(PUB) ? url.slice(PUB.length) : null)

let db
let alice
let bob
let aliceCookie
let bobCookie
let draft
let file
let key

beforeAll(async () => {
  db = await setupTestDb()
  setBlobImpl({
    hasPrivate: true,
    put: async (pathname, body, options) => {
      store.puts.push(options)
      const priv = options.access === 'private'
      store[priv ? 'private' : 'public'].set(pathname, { body, contentType: options.contentType })
      return { url: `${priv ? PRIV : PUB}${pathname}` }
    },
    del: async (urls) => {
      store.dels.push(urls)
      for (const url of urls) store[url.startsWith(PRIV) ? 'private' : 'public'].delete(keyOf(url))
    },
    list: async ({ prefix, private: isPrivate }) => {
      const map = store[isPrivate ? 'private' : 'public']
      const base = isPrivate ? PRIV : PUB
      return { files: [...map.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ url: base + k, size: 3 })), truncated: false }
    },
    get: async (pathname) => {
      store.gets.push(pathname)
      const found = store.private.get(pathname)
      return found ? { stream: new Blob([found.body]).stream(), contentType: found.contentType, size: found.body.byteLength } : null
    },
    // Metadata only: no body is returned, so nothing can be read from it (#786).
    head: async (pathname) => {
      store.heads.push(pathname)
      const found = store.private.get(pathname)
      return found ? { contentType: found.contentType, size: found.body.byteLength } : null
    },
    key: keyOf
  })
})

beforeEach(async () => {
  await db.reset()
  store.private.clear()
  store.public.clear()
  store.puts = []
  store.dels = []
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  bob = await db.insertUser({ github_id: 2, login: 'bob' })
  aliceCookie = await db.cookieFor(alice)
  bobCookie = await db.cookieFor(bob)
  draft = await db.insertDraft(alice.id)
  const res = await route(apiRequest(`/api/images?draftId=${draft.id}`, { method: 'POST', cookie: aliceCookie, headers: { 'content-type': 'image/png' }, body: makePng() }))
  expect(res.status).toBe(201)
  const { url } = await res.json()
  file = url
  key = keyOf(url)
})

const get = (path, cookie, headers) => route(apiRequest(`/api${path}`, { cookie, headers }))
const pathOf = () => `/images/${key.replace(/^drafts\//, '')}`

describe('private uploads', () => {
  it('stores new images in the private store and returns a private URL', () => {
    expect(store.puts[0].access).toBe('private')
    expect(file.startsWith(PRIV)).toBe(true)
    expect(store.public.size).toBe(0)
  })
})

describe('GET /api/images/:uid/:draft/:file', () => {
  it('streams the file to its owner with private cache and nosniff', async () => {
    const res = await get(pathOf(), aliceCookie)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toMatch(/^private/)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0)
  })

  it('answers 404 to another user, to nobody signed in and to a missing file', async () => {
    expect((await get(pathOf(), bobCookie)).status).toBe(404)
    expect((await get(pathOf())).status).toBe(404)
    expect((await get(`/images/${alice.id}/${draft.id}/nope.png`, aliceCookie)).status).toBe(404)
  })

  it('answers 404 for "." and ".." as the file name, also for the owner', async () => {
    expect((await get(`/images/${alice.id}/${draft.id}/.`, aliceCookie)).status).toBe(404)
    expect((await get(`/images/${alice.id}/${draft.id}/..`, aliceCookie)).status).toBe(404)
  })

  it('serves a stored type that is not a raster image as application/octet-stream, with nosniff', async () => {
    const stored = `drafts/${alice.id}/${draft.id}/x.svg`
    store.private.set(stored, { body: new TextEncoder().encode('<svg onload="alert(1)"/>'), contentType: 'image/svg+xml' })
    const res = await get(`/images/${alice.id}/${draft.id}/x.svg`, aliceCookie)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/octet-stream')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('answers 404 to an admin viewing as the owner', async () => {
    const admin = await db.insertUser({ github_id: 960015, login: 'shaked' })
    const adminCookie = await db.cookieFor(admin)
    const claim = await sealViewAs({ adminUid: admin.id, adminJti: decodeJwt(adminCookie.split('=')[1]).jti, targetUid: alice.id, targetGh: alice.github_id, targetLogin: alice.login, reason: 'test', vid: 'v1' })
    const res = await get(pathOf(), `${adminCookie}; xt_view_as=${claim}`, { 'x-xt-admin': '1' })
    expect(res.status).toBe(404)
  })

  it('serves a live signed link without sign-in, and refuses it when expired, altered or for another file', async () => {
    const link = new URL(signedImageUrl(file, APP_URL, alice.id))
    expect(link.origin).toBe(APP_URL)
    expect((await route(apiRequest(`${link.pathname}${link.search}`))).status).toBe(200)

    const exp = Number(link.searchParams.get('exp'))
    const sig = link.searchParams.get('sig')
    expect(verifyLink(key, exp, sig, (exp - LINK_SECONDS + 1) * 1000)).toBe(true)
    expect(verifyLink(key, exp, sig, (exp + 1) * 1000)).toBe(false)
    expect(verifyLink(key, exp + 60, sig)).toBe(false)
    expect(verifyLink(`${key}x`, exp, sig)).toBe(false)
    const expired = new URL(signedImageUrl(file, APP_URL, alice.id, Date.now() - 2 * LINK_SECONDS * 1000))
    expect((await route(apiRequest(`${expired.pathname}${expired.search}`))).status).toBe(404)
    expect((await route(apiRequest(`${link.pathname}?exp=${exp}&sig=${'0'.repeat(64)}`))).status).toBe(404)
  })

  it('never signs a file of another user, even when the draft holds its address', () => {
    expect(signedImageUrl(file, APP_URL, bob.id)).toBe(file)
  })

  it('leaves public (old) URLs unsigned', () => {
    expect(signedImageUrl(`${PUB}drafts/x/y/z.png`, APP_URL, alice.id)).toBe(`${PUB}drafts/x/y/z.png`)
  })
})

describe('attaching a private upload', () => {
  it('works after the in-memory shortcut is used up (another instance), only for the owner', async () => {
    await query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: 'a', images: [], embeddedTweet: null }])])
    const attach = (cookie) => route(apiRequest(`/api/drafts/${draft.id}/images`, { method: 'POST', cookie, body: { url: file, post_id: 'p1' } }))
    expect((await attach(aliceCookie)).status).toBeLessThan(300)
    await query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: 'a', images: [], embeddedTweet: null }])])
    expect((await attach(aliceCookie)).status).toBeLessThan(300)
    expect((await attach(bobCookie)).status).toBe(404)
  })
})

describe('MCP get_draft', () => {
  it('gives the thread view and the markdown a signed link for a private image', async () => {
    await query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: 'hi', images: [{ url: file }], embeddedTweet: null }])])
    const result = await callTool('get_draft', { id: draft.id }, { caller: { uid: alice.id, via: 'oauth', clientName: 'Test client' }, origin: APP_URL })
    const link = result._meta['x-thread/posts'][0].images[0].url
    expect(link).toMatch(new RegExp(`^${APP_URL}/api/images/${alice.id}/${draft.id}/[^?]+\\?exp=\\d+&sig=[0-9a-f]{64}$`))
    expect(result.content.map((part) => part.text).join('\n')).toContain(`Image 1: ${link}`)
  })

  it('with view card gives the thread view the same signed link, and no private address anywhere (#1021)', async () => {
    await query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: 'hi', images: [{ url: file }], embeddedTweet: null }])])
    const read = (view) => callTool('get_draft', { id: draft.id, view }, { caller: { uid: alice.id, via: 'oauth', clientName: 'Test client' }, origin: APP_URL })
    const posts = (result) => JSON.parse(JSON.stringify(result._meta['x-thread/posts']).replace(/exp=\d+&sig=[0-9a-f]{64}/g, 'signed'))
    const card = await read('card')
    expect(posts(card)).toEqual(posts(await read('full')))
    expect(posts(card)[0].images[0].url).toMatch(/\?signed$/)
    expect(JSON.stringify(card)).not.toContain('private.blob.vercel-storage.com')
  })
})

describe('export', () => {
  it('writes a signed link, not the private address, in the JSON export of the owner', async () => {
    await query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: 'hi', images: [{ url: file }], embeddedTweet: null }])])
    const body = await (await route(apiRequest(`/api/drafts/${draft.id}/export`, { cookie: aliceCookie }))).text()
    expect(body).toMatch(/\/api\/images\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[^"?]+\?exp=\d+&sig=[0-9a-f]{64}/)
    expect(body).not.toContain('private.blob.vercel-storage.com')
  })
})

describe('share page', () => {
  it('shows a private image through a signed link', async () => {
    await query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: 'hi', images: [{ url: file }], embeddedTweet: null }])])
    const token = (await (await route(apiRequest(`/api/drafts/${draft.id}/share-tokens`, { method: 'POST', cookie: aliceCookie }))).json()).token
    const html = await (await route(apiRequest(`/api/share/${token}.html`))).text()
    expect(html).toContain(`${APP_URL}/api/images/${alice.id}/${draft.id}/`)
    expect(html).toMatch(/exp=\d+&amp;sig=[0-9a-f]{64}/)
    expect(html).not.toContain('private.blob.vercel-storage.com')
  })
})

describe('both stores', () => {
  it('knows the owner of a file in either store', () => {
    expect(isOwnedBlobUrl(file, alice.id)).toBe(true)
    expect(isOwnedBlobUrl(file, bob.id)).toBe(false)
    expect(isOwnedBlobUrl(`${PUB}drafts/${alice.id}/${draft.id}/old.png`, alice.id)).toBe(true)
  })

  it('counts a private URL as used while a draft holds it', async () => {
    await query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: '', images: [{ url: file }] }])])
    expect((await usedImageUrls(query, alice.id, [file], null)).has(file)).toBe(true)
    expect((await usedImageUrls(query, alice.id, [file], draft.id)).has(file)).toBe(false)
  })

  it('deletes a private file and a public one', async () => {
    store.public.set(`drafts/${alice.id}/${draft.id}/old.png`, { body: new Uint8Array(1) })
    await deleteBlobUrls([file, `${PUB}drafts/${alice.id}/${draft.id}/old.png`])
    expect(store.private.size).toBe(0)
    expect(store.public.size).toBe(0)
  })

  it('lists the files of both stores for a user folder', async () => {
    store.public.set(`drafts/${alice.id}/${draft.id}/old.png`, { body: new Uint8Array(1) })
    const { files, truncated } = await listBlobPrefix(`drafts/${alice.id}/`)
    expect(files).toHaveLength(2)
    expect(truncated).toBe(false)
  })

  it('removes a whole user folder from both stores', async () => {
    store.public.set(`drafts/${alice.id}/${draft.id}/old.png`, { body: new Uint8Array(1) })
    const result = await removeBlobPrefix(`drafts/${alice.id}/`)
    expect(result).toMatchObject({ deleted: 2, remaining: 0 })
    expect(store.private.size + store.public.size).toBe(0)
  })

  it('still builds a put for a caller that asks for private', async () => {
    const out = await putBlob('drafts/a.png', new Uint8Array(1), { contentType: 'image/png' })
    expect(out.url.startsWith(PRIV)).toBe(true)
  })
})

describe('privateBlobExists (#786)', () => {
  it('checks a private file with the metadata call and never downloads it', async () => {
    const gets = store.gets.length
    const heads = store.heads.length
    expect(await privateBlobExists(key)).toBe(true)
    expect(await privateBlobExists(`drafts/${alice.id}/${draft.id}/missing.png`)).toBe(false)
    expect(store.heads.slice(heads)).toEqual([key, `drafts/${alice.id}/${draft.id}/missing.png`])
    expect(store.gets.length).toBe(gets)
  })
})

describe('list_drafts full (#786)', () => {
  const withImage = () => query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: 'hi', images: [{ url: file }], embeddedTweet: null }])])
  const signed = () => new RegExp(`^${APP_URL}/api/images/${alice.id}/${draft.id}/[^?]+\\?exp=\\d+&sig=[0-9a-f]{64}$`)

  it('REST gives the owner signed links, never the private address', async () => {
    await withImage()
    const body = await (await get('/drafts?published=false&limit=10', aliceCookie)).json()
    const listed = body.drafts.find((d) => d.id === draft.id)
    expect(listed.posts[0].images[0].url).toMatch(signed())
    expect(JSON.stringify(body)).not.toContain('private.blob.vercel-storage.com')
  })

  it('MCP list_drafts with detail full gives the same signed links', async () => {
    await withImage()
    const result = await callTool('list_drafts', { detail: 'full' }, { caller: { uid: alice.id, via: 'oauth', clientName: 'Test client' }, origin: APP_URL })
    const listed = result.structuredContent.drafts.find((d) => d.id === draft.id)
    expect(listed.posts[0].images[0].url).toMatch(signed())
    expect(JSON.stringify(result)).not.toContain('private.blob.vercel-storage.com')
  })
})

describe('duplicate keeps the stored image addresses (#786)', () => {
  it('the server copy holds the private address, not a signed link', async () => {
    await query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text: 'hi', images: [{ url: file }], embeddedTweet: null }])])
    const res = await route(apiRequest(`/api/drafts/${draft.id}/duplicate`, { method: 'POST', cookie: aliceCookie }))
    expect(res.status).toBe(201)
    const copy = (await res.json()).draft
    expect(copy.posts[0].images[0].url).toBe(file)
  })
})
