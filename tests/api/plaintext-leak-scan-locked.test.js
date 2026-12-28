// @vitest-environment node
// Plan H10 (issue #384), the locked drafts (#394, #400): the plain text of a locked draft never reaches the logs, any answer, a query
// parameter, any table or a stored file. The other drafts are in plaintext-leak-scan.test.js; both files share helpers/leak-scan.js.
// The admin sweep runs after the locked drafts are written, so the scans cover the admin answers too. All data here is fake.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://blob.test/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false }))
}))
// #394 PR B: images from a URL are fetched by a fake; its bytes carry the locked marker (lockedCalls sets it).
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { ADMIN_TOOLS } from '../../server/mcp/admin-tools.js'
import { createApiToken } from '../../server/tokens.js'
import { imageInfo, openBytes, openJson, postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { deleteBlobUrls, listBlobPrefix, putBlob } from '../../server/blob.js'
import { fetchRemoteImage } from '../../server/remote-image.js'
import { makePng, pngChunk } from './helpers/images.js'
import { sealRows } from '../../src/utils/lockDraft.js'
import { ADMIN_WEB, adminKeys, adminSweep, asText, captured, hits, isPosthogReport, keyRecord, mcpCall, mcpTokenFor, randomTag, rest, scanFor, seen, startLeakScan, startViewAs, statusOf, stopLeakScan, tableTexts } from './helpers/leak-scan.js'

// #394: a locked draft. Its own marker, sealed in the test as the browser seals it; the server only ever holds ciphertext.
// So the marker must be absent from every table (the draft tables too), every log line and every answer, the owner's
// browser answers included. Answers to anyone but the browser must not hold the ciphertext either (structure only).
const LOCK_MARK = `SEALEDTXT-${randomTag()}` // no 6-character piece in common with the other markers
const LOCK_HE = `נעול-${randomTag()}`
const lockLeaksIn = scanFor(LOCK_MARK, LOCK_HE)
// A stored file is read both ways: latin1 finds ASCII, UTF-8 finds Hebrew and emoji (a plain UTF-8 string is not found as latin1).
const storedTexts = (pathname, bytes) => ['latin1', 'utf8'].map((encoding) => [`stored file ${pathname} (${encoding})`, `${pathname}\n${Buffer.from(bytes).toString(encoding)}`])
// #400: a plain draft with history, then locked in the browser. Its own marker: before the lock it is plain (in the owner's
// answers and the draft tables); after the lock no table, answer, log line, query parameter or stored file may hold it.
const SWAP_MARK = `SWAPLOCK-${randomTag()}`
const SWAP_HE = `ננעל-${randomTag()}`
const swapLeaksIn = scanFor(SWAP_MARK, SWAP_HE)
// Alice, a user who is not part of the locked drafts: her marker is in her key record (#393), a plain draft and a mark on it before carol's calls run.
// Those calls read keys, drafts and marks, so no answer but alice's own, no log line and no table but user_keys may hold it.
const OTHER_MARK = `OTHERUSER${randomTag()}`
const otherLeaksIn = scanFor(OTHER_MARK)
const SWAP_STORE = 'https://leakscan.private.blob.vercel-storage.com/'
let swapDraftId
let swapFile // the plain image file of that draft
let swapOrphan // a plain file of that draft that no row uses
let swapSeenFrom // answers from this index on came after the lock
let swapParams = null
let swapParamsDone = []
let carol
let carolKey
let lockedDraft
let carolMcp
const sealedDrafts = [] // #394 PR B: the locked drafts an API token and an AI app made with plain text, sealed by the server
// #394 PR B (security review of PR 722): every query parameter sent while apps and tokens write locked drafts. The plain text
// must reach no query: a database's parameter or slow-query log would keep it. null when not capturing.
let lockedParams = null
let lockedParamsDone = []

/**
 * The locked draft calls (#394). Carol (a real key) makes a locked draft in the browser; then every surface reads and works
 * on it: her browser, her API token, her AI app (MCP), user B, the admin's own cookie and view-as. The plain marker goes
 * only into requests the server must refuse (plain text on a locked draft). Every `where` starts with "locked ".
 */
async function lockedCalls(viewAsCookie) {
  carol = await db.insertUser({ github_id: 3, login: 'carol', name: 'Carol Example' })
  const carolCookie = await db.cookieFor(carol)
  const carolToken = (await createApiToken(carol.id, { name: 'leak scan', expiresInDays: 1, via: 'web' })).token
  carolMcp = await mcpTokenFor(carol, 'xtc_leak_scan_carol')
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  carolKey = { pub: { kty: 'EC', crv: 'P-256', x, y }, priv: pair.privateKey }
  await rest('locked carol keys PUT', { method: 'PUT', path: '/keys/me', cookie: carolCookie, body: { public_key: carolKey.pub, wrapped_private: 'W'.repeat(60), wrapped_private_recovery: 'W'.repeat(60), salt: 'S'.repeat(22), iterations: 600000 } })
  const id = crypto.randomUUID()
  const sealedPost = async (postId, text, embeddedTweet = null) => ({ id: postId, sealed: await sealJson(carolKey.pub, postInfo(id, postId), { text, embeddedTweet }), xlen: 20, images: [] })
  const created = await rest('locked carol browser create', {
    method: 'POST',
    path: '/drafts',
    cookie: carolCookie,
    body: {
      locked: true,
      id,
      title: await sealJson(carolKey.pub, titleInfo(id), `${LOCK_MARK} title`),
      posts: [await sealedPost('l1', `${LOCK_MARK} one`, `https://x.com/${LOCK_MARK.slice(-8)}/status/123`), await sealedPost('l2', `${LOCK_HE} שתיים`), await sealedPost('l3', `${LOCK_MARK} three`)]
    }
  })
  lockedDraft = (await created.json()).draft
  const path = `/drafts/${id}`
  const token = { authorization: `Bearer ${carolToken}` }
  // The browser: reads and a sealed edit. Plain text on the locked draft is refused, with the marker in the request only.
  await rest('locked carol browser get', { path, cookie: carolCookie })
  await rest('locked carol browser list', { path: '/drafts?published=false', cookie: carolCookie })
  await rest('locked carol browser sealed edit', { method: 'PATCH', path, cookie: carolCookie, body: { posts: [await sealedPost('l1', `${LOCK_MARK} one, edited`), await sealedPost('l2', `${LOCK_HE} שתיים`), await sealedPost('l3', `${LOCK_MARK} three`)] } })
  await rest('locked carol browser plain patch (400)', { method: 'PATCH', path, cookie: carolCookie, body: { title: `${LOCK_MARK} plain`, posts: [{ id: 'l1', text: `${LOCK_HE} plain` }] } })
  await rest('locked carol browser plain post (400)', { method: 'PATCH', path: `${path}/posts/l1`, cookie: carolCookie, body: { text: `${LOCK_MARK} plain` } })
  await rest('locked carol browser revision', { path: `${path}/revisions/1`, cookie: carolCookie })
  // Her API token and her AI app: structure only. From here on every query parameter is kept and scanned (lockedParams).
  lockedParams = []
  for (const [where, req] of [
    ['get', { path }], ['list', { path: '/drafts?published=false' }], ['summary', { path: '/drafts?published=false&view=summary' }], ['outline', { path: `${path}/outline` }],
    ['export (409)', { path: `${path}/export?format=text` }], ['duplicate (409)', { method: 'POST', path: `${path}/duplicate` }],
    ['share (409)', { method: 'POST', path: `${path}/share-tokens`, body: {} }], ['revisions', { path: `${path}/revisions` }], ['revision', { path: `${path}/revisions/1?against=current` }],
    ['plain patch (400)', { method: 'PATCH', path, body: { posts: [{ id: 'l1', text: `${LOCK_MARK} token` }] } }],
    ['add post (sealed)', { method: 'POST', path: `${path}/posts`, body: { text: `${LOCK_HE} token` } }]
  ]) await rest(`locked carol token ${where}`, { ...req, headers: token })
  for (const [name, args] of [
    ['get_draft', { id }], ['get_draft_outline', { id }], ['list_drafts', { detail: 'full' }], ['export_draft', { id }], ['duplicate_draft', { id }],
    ['list_revisions', { id }], ['get_revision', { id, revision: 1, against: 'current' }],
    ['update_post', { id, post_id: 'l2', text: `${LOCK_MARK} app` }], ['add_post', { id, text: `${LOCK_HE} app` }], ['update_draft', { id, title: `${LOCK_MARK} app title` }],
    ['move_post', { id, post_id: 'l3', position: 1 }], ['remove_post', { id, post_id: 'l2' }], ['restore_revision', { id, revision: 1 }], ['publish_draft', { id }]
  ]) {
    if (name === 'restore_revision') args.version = (await db.pg.query('select version from drafts where id = $1', [id])).rows[0].version
    await mcpCall(`locked carol MCP ${name}`, carolMcp, 'tools/call', { name, arguments: args })
  }
  await sealedWriteCalls(token)
  lockedParamsDone = lockedParams
  lockedParams = null
  // Everyone else: user B, the admin's own cookie and bearer, view-as.
  await rest('locked bob get', { path, cookie: bobCookie })
  await rest('locked admin own cookie get', { path, cookie: adminCookie, headers: ADMIN_WEB })
  await mcpCall('locked admin bearer MCP get_draft', adminMcp, 'tools/call', { name: 'get_draft', arguments: { id } })
  await rest('locked admin view-as list', { path: '/drafts?published=true', cookie: viewAsCookie, headers: ADMIN_WEB })
}

/**
 * #394 PR B: every sealed-write path, with the locked marker in the plain text the token or the AI app sends: create, a post,
 * a title, a new post, an image from a URL (the marker in the source URL and in the image bytes), and refusals (long, stale).
 * The server seals each at once, so the marker must be absent from every table, log line, answer and stored file.
 */
async function sealedWriteCalls(token) {
  fetchRemoteImage.mockImplementation(async () => ({ bytes: makePng([pngChunk('IDAT', [...Buffer.from(LOCK_MARK)])]) }))
  const created = await rest('locked carol token sealed create', {
    method: 'POST',
    path: '/drafts',
    headers: token,
    body: { locked: true, title: `${LOCK_MARK} token title`, posts: [{ id: 't1', text: `${LOCK_HE} token create`, embeddedTweet: `https://x.com/${LOCK_MARK.slice(-8)}/status/123` }, { id: 't2', text: `${LOCK_MARK} two` }] }
  })
  const id = (await created.json()).draft.id
  sealedDrafts.push(id)
  const path = `/drafts/${id}`
  for (const [where, req] of [
    ['sealed post', { method: 'PATCH', path: `${path}/posts/t1`, body: { text: `${LOCK_MARK} token patch`, embeddedTweet: 'https://x.com/fake_user/status/394' } }],
    ['sealed title', { method: 'PATCH', path, body: { title: `${LOCK_HE} token title` } }],
    ['sealed add post', { method: 'POST', path: `${path}/posts`, body: { text: `${LOCK_MARK} token add`, after_post_id: 't1' } }],
    ['sealed image from-url', { method: 'POST', path: '/images/from-url', body: { draftId: id, url: `https://example.com/${LOCK_MARK}.png` } }],
    ['sealed image in a post', { method: 'POST', path: `${path}/images`, body: { url: `https://example.com/${LOCK_MARK}/b.png`, post_id: 't2' } }],
    ['sealed long post (400)', { method: 'PATCH', path: `${path}/posts/t2`, body: { text: `${LOCK_MARK} ${'x'.repeat(300)}` } }],
    ['sealed stale post (412)', { method: 'PATCH', path: `${path}/posts/t2`, headers: { 'if-match': '"99999"' }, body: { text: `${LOCK_HE} stale` } }],
    ['sealed posts on update (400)', { method: 'PATCH', path, body: { title: `${LOCK_MARK} t`, posts: [{ id: 't1', text: `${LOCK_MARK} p` }] } }]
  ]) await rest(`locked carol token ${where}`, { ...req, headers: { ...token, ...req.headers } })
  const made = await mcpCall('locked carol MCP sealed create_draft', carolMcp, 'tools/call', {
    name: 'create_draft',
    arguments: { locked: true, title: `${LOCK_HE} app title`, posts: [{ text: `${LOCK_MARK} app one` }, { text: `${LOCK_HE} app two` }] }
  })
  const appId = JSON.parse((await made.json()).result.content[0].text).draft.id
  sealedDrafts.push(appId)
  const first = (await db.pg.query('select posts from drafts where id = $1', [appId])).rows[0].posts[0].id
  for (const [name, args] of [
    ['update_post', { id: appId, post_id: first, text: `${LOCK_HE} app patch`, embeddedTweet: 'https://x.com/fake_user/status/394' }],
    ['add_post', { id: appId, text: `${LOCK_MARK} app add` }],
    ['update_draft', { id: appId, title: `${LOCK_MARK} app title 2` }],
    ['add_image_from_url', { draftId: appId, postId: first, url: `https://example.com/${LOCK_HE}.png` }],
    ['add_image_from_url (upload only)', { draftId: appId, url: `https://example.com/${LOCK_MARK}/c.png` }],
    ['update_post (long, refused)', { id: appId, post_id: first, text: `${LOCK_HE} ${'x'.repeat(300)}` }]
  ]) await mcpCall(`locked carol MCP sealed ${name}`, carolMcp, 'tools/call', { name: name.split(' ')[0], arguments: args })
}

/**
 * #400: carol's plain draft with history and an image (the marker in every text and in the image bytes), locked in the browser
 * with the browser's own code. From the lock call on, every answer and query parameter is kept for the scan.
 */
async function swapCalls() {
  const cookie = await db.cookieFor(carol)
  const original = putBlob.getMockImplementation()
  const originalList = listBlobPrefix.getMockImplementation()
  putBlob.mockImplementation(async (pathname) => ({ url: `${SWAP_STORE}${pathname}` })) // files of the user's own store
  // The store's listing: every file put under the folder and not deleted since.
  listBlobPrefix.mockImplementation(async (prefix) => {
    const gone = new Set(deleteBlobUrls.mock.calls.flatMap(([urls]) => urls))
    const files = putBlob.mock.calls.map(([pathname]) => `${SWAP_STORE}${pathname}`).filter((url) => url.startsWith(`${SWAP_STORE}${prefix}`) && !gone.has(url))
    return { files: files.map((url) => ({ url, size: 1 })), truncated: false }
  })
  const bytesOf = (url) => putBlob.mock.calls.find(([pathname]) => url === `${SWAP_STORE}${pathname}`)?.[1]
  try {
    const created = await rest('swap carol create', { method: 'POST', path: '/drafts', cookie, body: { title: `${SWAP_MARK} title`, posts: [{ id: 's1', text: `${SWAP_MARK} one`, embeddedTweet: `https://x.com/${SWAP_MARK.slice(-8)}/status/123` }, { id: 's2', text: `${SWAP_HE} two` }] } })
    swapDraftId = (await created.json()).draft.id
    const path = `/drafts/${swapDraftId}`
    const up = await rest('swap carol image', { method: 'POST', path: `/images?draftId=${swapDraftId}`, cookie, headers: { 'content-type': 'image/png' }, body: makePng([pngChunk('IDAT', [...Buffer.from(SWAP_MARK)])]) })
    swapFile = (await up.json()).url
    // A plain file with the marker that no row uses: the lock must remove it too.
    const orphan = await rest('swap carol orphan image', { method: 'POST', path: `/images?draftId=${swapDraftId}`, cookie, headers: { 'content-type': 'image/png' }, body: makePng([pngChunk('IDAT', [...Buffer.from(SWAP_HE)])]) })
    swapOrphan = (await orphan.json()).url
    await db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [swapDraftId])
    await rest('swap carol edit', { method: 'PATCH', path, cookie, body: { title: `${SWAP_HE} title 2`, posts: [{ id: 's2', text: `${SWAP_HE} two, edited` }, { id: 's1', text: `${SWAP_MARK} one`, images: [{ url: swapFile }] }] } })
    const rows = await (await rest('swap carol rows', { path: `${path}/rows`, cookie })).json()
    const io = {
      fetchFile: async (url) => bytesOf(url) ?? null,
      upload: async (fileId, bytes) => (await (await rest('swap carol sealed upload', { method: 'POST', path: `/images?draftId=${swapDraftId}&for=lock&fileId=${fileId}`, cookie, headers: { 'content-type': 'application/octet-stream' }, body: bytes })).json()).url
    }
    const body = await sealRows(rows, carolKey.pub, io)
    swapSeenFrom = seen.length
    swapParams = []
    await rest('swap carol lock', { method: 'POST', path: `${path}/lock`, cookie, body, headers: { 'if-match': `"${rows.draft.version}"` } })
    for (const [where, req] of [['get', { path }], ['rows', { path: `${path}/rows` }], ['revisions', { path: `${path}/revisions` }], ['revision', { path: `${path}/revisions/1?against=current` }]]) {
      await rest(`swap carol browser ${where}`, { ...req, cookie })
    }
    await mcpCall('swap carol MCP get_draft', carolMcp, 'tools/call', { name: 'get_draft', arguments: { id: swapDraftId } })
    await mcpCall('swap carol MCP get_revision', carolMcp, 'tools/call', { name: 'get_revision', arguments: { id: swapDraftId, revision: 1 } })
  } finally {
    swapParamsDone = swapParams ?? []
    swapParams = null
    putBlob.mockImplementation(original)
    listBlobPrefix.mockImplementation(originalList)
  }
}

let db
let bobCookie
let adminCookie
let adminMcp

function onQuery(_text, params) {
  if (lockedParams) lockedParams.push(JSON.stringify(params, asText))
  if (swapParams) swapParams.push(JSON.stringify(params, asText))
}

beforeAll(async () => {
  const world = await startLeakScan({ onQuery })
  ;({ db, bobCookie, adminCookie, adminMcp } = world)
  await rest('alice keys PUT', { method: 'PUT', path: '/keys/me', cookie: world.aliceCookie, body: keyRecord(OTHER_MARK) })
  const created = await rest('alice create', { method: 'POST', path: '/drafts', cookie: world.aliceCookie, body: { title: `${OTHER_MARK} title`, posts: [{ id: 'a1', text: `${OTHER_MARK} post` }] } })
  const otherDraft = (await created.json()).draft.id
  await rest('alice mark', { method: 'POST', path: `/drafts/${otherDraft}/marks`, cookie: world.aliceCookie, body: { post_id: 'a1', start: 0, end: OTHER_MARK.length, quote: OTHER_MARK, kind: 'note', note: OTHER_MARK } })
  await lockedCalls(await startViewAs(world))
  await swapCalls()
  await adminSweep(world)
}, 20000)

afterAll(stopLeakScan)

describe('plaintext leak scan: a locked draft (#394)', () => {
  const locked = () => seen.filter(([where]) => where.startsWith('locked '))
  // Answers that go to the browser hold ciphertext by design; every other answer must hold none.
  const browser = ([where]) => where.startsWith('locked carol browser') || where === 'locked carol keys PUT'

  it('the calls ran and answered as expected', () => {
    const status = (where) => statusOf(seen.find(([w]) => w === where)[1])
    expect(status('locked carol browser create')).toBe(201)
    expect(status('locked carol browser sealed edit')).toBe(200)
    expect(status('locked carol browser plain patch (400)')).toBe(400)
    expect(status('locked carol browser plain post (400)')).toBe(400)
    expect(status('locked carol token get')).toBe(200)
    expect(status('locked carol token plain patch (400)')).toBe(400)
    for (const where of ['export (409)', 'duplicate (409)', 'share (409)']) expect(status(`locked carol token ${where}`), where).toBe(409)
    expect(status('locked bob get')).toBe(404)
    for (const name of ['update_post', 'add_post', 'update_draft', 'move_post', 'remove_post', 'restore_revision', 'publish_draft', 'get_draft']) {
      expect(seen.find(([w]) => w === `locked carol MCP ${name}`)[1], name).not.toContain('"isError":true')
    }
    for (const name of ['duplicate_draft', 'export_draft']) {
      expect(seen.find(([w]) => w === `locked carol MCP ${name}`)[1], name).toContain('"isError":true')
    }
    // #394 PR B: the sealed writes answered as a write does, and the refusals as refusals.
    expect(status('locked carol token add post (sealed)')).toBe(200)
    expect(status('locked carol token sealed create')).toBe(201)
    for (const where of ['sealed post', 'sealed title', 'sealed add post', 'sealed image in a post']) expect(status(`locked carol token ${where}`), where).toBe(200)
    expect(status('locked carol token sealed image from-url')).toBe(201)
    expect(status('locked carol token sealed long post (400)')).toBe(400)
    expect(status('locked carol token sealed stale post (412)')).toBe(412)
    expect(status('locked carol token sealed posts on update (400)')).toBe(400)
    for (const name of ['create_draft', 'update_post', 'add_post', 'update_draft', 'add_image_from_url', 'add_image_from_url (upload only)']) {
      expect(seen.find(([w]) => w === `locked carol MCP sealed ${name}`)[1], name).not.toContain('"isError":true')
    }
    expect(seen.find(([w]) => w === 'locked carol MCP sealed update_post (long, refused)')[1]).toContain('"isError":true')
  })

  it('no answer holds a piece of the locked marker: not the owner\'s browser, not an AI app, not anyone else', () => {
    expect(locked().length).toBeGreaterThan(30)
    expect(lockLeaksIn(seen)).toEqual([])
  })

  it('no query parameter holds a piece of the locked marker while apps and tokens write locked drafts (#394 PR B)', () => {
    // create, update_post, update_draft (title), add_post, images from a URL, and the refused calls, over REST and MCP.
    expect(lockedParamsDone.length).toBeGreaterThan(50)
    expect(lockLeaksIn(lockedParamsDone.map((params, i) => [`query parameters ${i}`, params]))).toEqual([])
  })

  it('no log line holds a piece of the locked marker', () => {
    expect(captured.filter(isPosthogReport).length, 'the reports to PostHog are scanned too').toBeGreaterThan(0)
    expect(lockLeaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
  })

  it('no table holds a piece of the locked marker, the draft and revision tables included', async () => {
    expect(lockLeaksIn(await tableTexts())).toEqual([])
  })

  it('the draft and its revisions hold the marker sealed: it opens with the key (a control)', async () => {
    const { rows } = await db.pg.query('select title, posts, locked, is_published from drafts where id = $1', [lockedDraft.id])
    expect(rows[0]).toMatchObject({ locked: true, is_published: true })
    expect(await openJson(carolKey.priv, titleInfo(lockedDraft.id), JSON.parse(rows[0].title))).toBe(`${LOCK_MARK} title`)
    const opened = await Promise.all(rows[0].posts.map((post) => openJson(carolKey.priv, postInfo(lockedDraft.id, post.id), post.sealed)))
    expect(opened.map((value) => value.text).join(' ')).toContain(LOCK_MARK)
    const { rows: versions } = await db.pg.query('select body from draft_post_versions where draft_id = $1', [lockedDraft.id])
    expect(versions.length).toBeGreaterThan(3)
  })

  it('the drafts a token and an AI app wrote in plain text hold every marker sealed: it opens with the key (#394 PR B, a control)', async () => {
    expect(sealedDrafts).toHaveLength(2)
    const opened = []
    for (const id of sealedDrafts) {
      const { rows } = await db.pg.query('select title, posts, locked from drafts where id = $1', [id])
      expect(rows[0].locked).toBe(true)
      expect(rows[0].posts.every((post) => post.text === undefined && post.embeddedTweet === undefined)).toBe(true)
      opened.push(await openJson(carolKey.priv, titleInfo(id), JSON.parse(rows[0].title)))
      for (const post of rows[0].posts) opened.push(await openJson(carolKey.priv, postInfo(id, post.id), post.sealed))
    }
    const text = JSON.stringify(opened)
    for (const marker of [LOCK_MARK, LOCK_HE]) expect(text).toContain(marker)
    for (const sent of ['token patch', 'token add', 'app patch', 'app add', 'app title 2']) expect(text, sent).toContain(sent)
  })

  it('every image file stored for a locked draft is sealed: no stored file holds a piece of the marker, and each opens (#394 PR B)', async () => {
    const files = putBlob.mock.calls.filter(([pathname]) => sealedDrafts.some((id) => pathname.includes(id)))
    expect(files).toHaveLength(4)
    expect(lockLeaksIn(files.flatMap(([pathname, bytes]) => storedTexts(pathname, bytes)))).toEqual([])
    // the scan itself: a Hebrew marker planted in a stored file is found (the UTF-8 read), so the check above can see one
    expect(lockLeaksIn(storedTexts('planted/hebrew.png', Buffer.from(`${LOCK_HE} planted`, 'utf8'))).length).toBeGreaterThan(0)
    for (const [pathname, bytes, options] of files) {
      expect(options.contentType).toBe('application/octet-stream')
      const [draftId, file] = pathname.split('/').slice(2)
      expect(Buffer.from(await openBytes(carolKey.priv, imageInfo(draftId, file.split('.')[0]), bytes)).toString('latin1')).toContain(LOCK_MARK) // a control
    }
  })

  it('no answer but the browser\'s holds a ciphertext of the locked draft (AI apps, tokens and others get the structure)', async () => {
    const { rows } = await db.pg.query(
      `select d.title, d.posts, (select jsonb_agg(v.body) from draft_post_versions v where v.draft_id = d.id) as bodies from drafts d where d.id = any($1::uuid[])`,
      [[lockedDraft.id, ...sealedDrafts]]
    )
    expect(rows).toHaveLength(3)
    const ciphers = rows.flatMap((row) => [...(row.title ? [JSON.parse(row.title).c] : []), ...[...row.posts, ...row.bodies].filter(Boolean).map((post) => post.sealed.c)]).map((c) => c.slice(0, 24))
    const others = seen.filter((entry) => !browser(entry))
    const hits = others.flatMap(([where, text]) => ciphers.filter((c) => text.includes(c)).map(() => where))
    expect(hits).toEqual([])
    expect(seen.filter(browser).some(([, text]) => ciphers.some((c) => text.includes(c)))).toBe(true) // a control
  })
})

describe('plaintext leak scan: an existing draft locked in the browser (#400)', () => {
  const after = () => seen.slice(swapSeenFrom)

  it('the lock answered 200 and the draft is locked; before it, the owner\'s answers held the marker (a control)', async () => {
    expect(statusOf(seen.find(([w]) => w === 'swap carol lock')[1])).toBe(200)
    expect((await db.pg.query('select locked from drafts where id = $1', [swapDraftId])).rows[0].locked).toBe(true)
    expect(swapLeaksIn(seen.slice(0, swapSeenFrom)).length).toBeGreaterThan(0)
  })

  it('no table holds a piece of the marker after the lock, the draft and revision tables included', async () => {
    expect(swapLeaksIn(await tableTexts())).toEqual([])
    const { rows } = await db.pg.query('select count(*)::int as n from draft_post_versions where draft_id = $1', [swapDraftId])
    expect(rows[0].n).toBeGreaterThan(2) // the history was sealed, not dropped
  })

  it('no answer from the lock on holds a piece of the marker, and no log line ever does', () => {
    expect(after().length).toBeGreaterThan(6)
    expect(swapLeaksIn(after())).toEqual([])
    expect(swapLeaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
  })

  it('no query parameter of the lock call or the reads after it holds a piece of the marker', () => {
    expect(swapParamsDone.length).toBeGreaterThan(5)
    expect(swapLeaksIn(swapParamsDone.map((params, i) => [`query parameters ${i}`, params]))).toEqual([])
  })

  it('the plain image files, also one no row used, were deleted after the lock; every file still stored for the draft is sealed', () => {
    const deletedUrls = deleteBlobUrls.mock.calls.flatMap(([urls]) => urls)
    expect(deletedUrls).toContain(swapFile)
    expect(deletedUrls).toContain(swapOrphan)
    const stored = putBlob.mock.calls.filter(([pathname]) => pathname.includes(swapDraftId) && !deletedUrls.includes(`${SWAP_STORE}${pathname}`))
    expect(stored.length).toBe(1)
    expect(stored[0][0].endsWith('.sealed')).toBe(true)
    expect(swapLeaksIn(stored.flatMap(([pathname, bytes]) => storedTexts(pathname, bytes)))).toEqual([])
  })
})

describe('plaintext leak scan: what else the locked draft calls could show', () => {
  const isSweep = ([where]) => where.startsWith('admin REST GET ') || where.startsWith('admin MCP ')

  it('every admin route and tool was called after the locked drafts were written, and every admin read answered 200', () => {
    expect([...hits].sort()).toEqual([...adminKeys].sort())
    const tools = new Set(seen.filter(([where]) => where.startsWith('admin MCP ')).map(([where]) => where.slice('admin MCP '.length)))
    expect([...tools].sort()).toEqual(ADMIN_TOOLS.map((tool) => tool.name).sort())
    expect(seen.findIndex(isSweep)).toBeGreaterThan(seen.findLastIndex(([where]) => where.startsWith('locked ') || where.startsWith('swap ')))
    const reads = seen.filter(([where]) => where.startsWith('admin REST GET '))
    expect(reads.map(([where, text]) => [where, statusOf(text)]).filter(([, status]) => status !== 200)).toEqual([])
  })

  it('no log line and no admin answer holds a value sealed with the server key (`xenc1:`)', () => {
    expect(seen.filter(([where, text]) => where.startsWith('admin') && text.includes('xenc1:')).map(([where]) => where)).toEqual([])
    expect(captured.filter((line) => line.includes('xenc1:'))).toEqual([])
  })

  it('another user\'s key record, draft and mark reach no answer but their own, no log line and no table but user_keys', async () => {
    const own = seen.filter(([where]) => where.startsWith('alice '))
    expect(own.map(([, text]) => statusOf(text))).toEqual([201, 201, 201])
    expect(own.every((entry) => otherLeaksIn([entry]).length > 0)).toBe(true) // a control: the scan sees the marker where it belongs
    expect(otherLeaksIn(seen.filter((entry) => !own.includes(entry)))).toEqual([])
    expect(otherLeaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
    const tables = await tableTexts()
    const isKeys = ([where]) => where === 'table user_keys'
    expect(otherLeaksIn(tables.filter(isKeys)).length).toBeGreaterThan(0) // a control
    expect(otherLeaksIn(tables.filter((entry) => !isKeys(entry)))).toEqual([])
  })
})
