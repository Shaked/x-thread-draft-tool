// @vitest-environment node
// Plan H10 (issue #384, epic #273): draft text never reaches the logs, the error answers, the answers a
// second user gets, the admin answers (REST, MCP and "view as") or any table. Since H13b (#389) a test master key is set
// here, so the draft and revision tables hold the text sealed with the server key and are no longer an exception.
// Each draft carries a unique marker in English and in Hebrew, at the start of every field. Every 6-character
// piece of each marker is searched for. All data here is fake. The test seeds once, then checks.
import { randomBytes } from 'node:crypto'
import { format } from 'node:util'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://blob.test/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false }))
}))
// #394 PR B: images from a URL are fetched by a fake; its bytes carry the locked marker (lockedCalls sets it).
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { ROUTES, route } from '../../server/router.js'
import { setQueryImpl } from '../../server/db.js'
import { flushMetrics } from '../../server/metrics/record.js'
import { runAs } from '../../server/caller-context.js'
import { callTool } from '../../server/mcp/tools.js'
import { issuePair, resolveAccess } from '../../server/oauth/tokens.js'
import { ADMIN_REST_ROUTES, ADMIN_TOOLS } from '../../server/mcp/admin-tools.js'
import { createApiToken } from '../../server/tokens.js'
import { imageInfo, openBytes, openJson, postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { deleteBlobUrls, listBlobPrefix, putBlob } from '../../server/blob.js'
import { fetchRemoteImage } from '../../server/remote-image.js'
import { makePng, pngChunk } from './helpers/images.js'
import { sealRows } from '../../src/utils/lockDraft.js'
import { openDraft, resetSealingGate } from '../../server/data-keys.js'
import { looksSealed } from '../../server/data-crypto.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

// H13b (#389): a fake, constant master key, set for this file only. Every draft written through the app is sealed with it,
// so no table may hold a piece of a marker: the draft and revision tables hold `xenc1:` values instead.
const TEST_MASTER = Buffer.alloc(32, 13).toString('base64')

// Error answers that may hold draft text, each with its reason. The stale-save answer (412, #359) returns
// the current draft to the owner whose request was stale, so the client can merge. It is checked for that one
// caller only (see the 412 tests). Every other error answer is checked.
const OWNER_ONLY_ANSWERS = ['error: stale If-Match (alice REST, owner 412)', 'error: stale restore (alice REST, owner 412)']

const MCP = `${APP_URL}/api/mcp`
const MODERN = '2026-07-28'
const NIL = '00000000-0000-0000-0000-000000000000'
const ADMIN_GITHUB_ID = 960015
const FUTURE = new Date(Date.now() + 24 * 60 * 60 * 1000)
const ADMIN_WEB = { 'x-xt-admin': '1' }

// 8 random letters from g to v: never a hex digit, so no 6-character piece can match the SHA-256 hex keys that the
// revision tables and other tables hold by chance (a hex-only piece did on CI, #394).
const randomTag = () => Array.from(randomBytes(8), (byte) => String.fromCharCode(103 + (byte % 16))).join('')
const EN = `LEAKMARK-${randomTag()}`
const HE = `סימון-${randomTag()}`
const PIECES = [EN, HE].flatMap((marker) => Array.from({ length: marker.length - 5 }, (_, i) => marker.slice(i, i + 6)))

/** The (where, text) pairs that hold a piece of a marker, one line per hit. */
function leaksIn(entries) {
  return entries.flatMap(([where, text]) => PIECES.filter((piece) => text.includes(piece)).map((piece) => `${where}: "${piece}"`))
}

// #393: the private-drafts key record. Its own marker, in each wrap and the salt (letters and digits only, so the server accepts it).
// Only its owner's own answers may hold it: the owner's PUT and GET are the one allowed place. Nobody else's answer, no log line.
const KEY_MARK = `KEYMARK${randomTag()}`
const KEY_PIECES = Array.from({ length: KEY_MARK.length - 5 }, (_, i) => KEY_MARK.slice(i, i + 6))
const OWNER_KEY_ANSWERS = ['alice keys PUT', 'alice keys GET']
// The 409 answer (alice keys PUT other key) is checked with the others: it must not echo the wraps.
const keyLeaksIn = (entries) => entries.flatMap(([where, text]) => KEY_PIECES.filter((piece) => text.includes(piece)).map((piece) => `${where}: "${piece}"`))

// #394: a locked draft. Its own marker, sealed in the test as the browser seals it; the server only ever holds ciphertext.
// So the marker must be absent from every table (the draft tables too), every log line and every answer, the owner's
// browser answers included. Answers to anyone but the browser must not hold the ciphertext either (structure only).
const LOCK_MARK = `SEALEDTXT-${randomTag()}` // no 6-character piece in common with the other markers
const LOCK_HE = `נעול-${randomTag()}`
const LOCK_PIECES = [LOCK_MARK, LOCK_HE].flatMap((marker) => Array.from({ length: marker.length - 5 }, (_, i) => marker.slice(i, i + 6)))
const lockLeaksIn = (entries) => entries.flatMap(([where, text]) => LOCK_PIECES.filter((piece) => text.includes(piece)).map((piece) => `${where}: "${piece}"`))
// A stored file is read both ways: latin1 finds ASCII, UTF-8 finds Hebrew and emoji (a plain UTF-8 string is not found as latin1).
const storedTexts = (pathname, bytes) => ['latin1', 'utf8'].map((encoding) => [`stored file ${pathname} (${encoding})`, `${pathname}\n${Buffer.from(bytes).toString(encoding)}`])
// #400: a plain draft with history, then locked in the browser. Its own marker: before the lock it is plain (in the owner's
// answers and the draft tables); after the lock no table, answer, log line, query parameter or stored file may hold it.
const SWAP_MARK = `SWAPLOCK-${randomTag()}`
const SWAP_HE = `ננעל-${randomTag()}`
const SWAP_PIECES = [SWAP_MARK, SWAP_HE].flatMap((marker) => Array.from({ length: marker.length - 5 }, (_, i) => marker.slice(i, i + 6)))
const swapLeaksIn = (entries) => entries.flatMap(([where, text]) => SWAP_PIECES.filter((piece) => text.includes(piece)).map((piece) => `${where}: "${piece}"`))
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
// Draft marks (docs/plans/draft-marks.md Task 2): every query parameter sent while a mark is written and read, with sealing on.
let markParams = null
let markParamsDone = []
let markId

/** Every byte field as text, so a marker stored as bytes is found too. */
const asText = (_key, value) => (value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : value)

/** The restore route calls (#379), after the revision routes. Uses the module's drafts and cookies. */
async function restoreCalls(viewAsCookie) {
  // The restore route (#379). Alice restores revision 1 of each draft (her answer is not scanned for the marker); her stale
  // tag is a 412 with her draft (owner-only, listed in OWNER_ONLY_ANSWERS). Every other caller gets no text: bob 404, the
  // admin's own cookie 404, view-as 403 (a write), an MCP bearer on REST 401. The error answers are scanned.
  for (const draft of [draftEn, draftHe]) {
    await rest('alice REST restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, cookie: aliceCookie })
    await rest('bob REST restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, cookie: bobCookie })
    await rest('admin own cookie: restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, cookie: adminCookie, headers: ADMIN_WEB })
    await rest('admin view-as: restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, cookie: viewAsCookie, headers: ADMIN_WEB })
    await rest('admin bearer token: restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, headers: { authorization: `Bearer ${adminMcp}` } })
  }
  // A later revision of its own (revision 1 is aged first, so no merge), so the current draft differs from revision 1 and the
  // stale tag is a 412. Written through the route: the title is sealed, so it cannot be changed in SQL.
  await db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [draftEn.id])
  await rest('alice REST edit title', { method: 'PATCH', path: `/drafts/${draftEn.id}`, cookie: aliceCookie, body: { title: `${EN} English title (edited)` } })
  await rest('error: stale restore (alice REST, owner 412)', { method: 'POST', path: `/drafts/${draftEn.id}/revisions/1/restore`, cookie: aliceCookie, headers: { 'if-match': '"99999"' } })
  await rest('error: restore not found (alice REST)', { method: 'POST', path: `/drafts/${draftEn.id}/revisions/99999/restore`, cookie: aliceCookie })
  for (const [draft, marker, name] of [[draftEn, EN, 'English'], [draftHe, HE, 'Hebrew']]) {
    await rest(`error: restore bad seq (alice REST, ${name} marker in the path)`, { method: 'POST', path: `/drafts/${draft.id}/revisions/${encodeURIComponent(marker)}/restore`, cookie: aliceCookie })
  }
}

/** The three revision tools (#380). Alice reads and restores (her answers are not scanned for the marker); her stale version is an
 * error answer with no text. Every other caller gets no text: bob an error result, the admin's MCP bearer an error result for a
 * draft that is not the admin's, and a view-as caller a refusal. The error answers are scanned with the other errors. */
async function revisionToolCalls() {
  const args = (draft) => [
    ['list_revisions', { id: draft.id }],
    ['get_revision', { id: draft.id, revision: 1 }],
    ['restore_revision', { id: draft.id, revision: 1, version: 1 }]
  ]
  const viewing = { uid: alice.id, gh: '1', login: 'alice', via: 'session', suspended: false, viewAs: { adminUid: admin.id, adminLogin: 'shaked', expiresAt: Date.now() + 60000 } }
  for (const draft of [draftEn, draftHe]) {
    await mcpCall('alice MCP list_revisions', aliceMcp, 'tools/call', { name: 'list_revisions', arguments: { id: draft.id } })
    await mcpCall('alice MCP get_revision', aliceMcp, 'tools/call', { name: 'get_revision', arguments: { id: draft.id, revision: 1, against: 'current' } })
    for (const [name, toolArgs] of args(draft)) {
      await mcpCall(`bob MCP ${name}`, bobMcp, 'tools/call', { name, arguments: toolArgs })
      await mcpCall(`admin bearer MCP ${name}`, adminMcp, 'tools/call', { name, arguments: toolArgs })
      const refused = await callTool(name, toolArgs, { caller: viewing, origin: APP_URL })
      seen.push([`admin view-as MCP ${name}`, `${refused.isError ? 403 : 200}\n${JSON.stringify(refused)}`])
    }
  }
  // A stale version: a 412 as a tool answer, with the version and no draft text.
  await mcpCall('error: stale revision tool (alice MCP)', aliceMcp, 'tools/call', { name: 'restore_revision', arguments: { id: draftEn.id, revision: 1, version: 1 } })
  await mcpCall('alice MCP restore_revision', aliceMcp, 'tools/call', { name: 'restore_revision', arguments: { id: draftHe.id, revision: 1, version: (await db.pg.query('select version from drafts where id = $1', [draftHe.id])).rows[0].version } })
}

/** The key routes (#393): alice stores a record with the marker in each wrap; everyone else gets no wrap. */
async function keyCalls(viewAsCookie) {
  const fill = (n) => (KEY_MARK + 'P'.repeat(n)).slice(0, n)
  const record = {
    public_key: { kty: 'EC', crv: 'P-256', x: 'A'.repeat(43), y: 'B'.repeat(43) },
    wrapped_private: `${KEY_MARK}${fill(100)}`,
    wrapped_private_recovery: `${KEY_MARK}${fill(100)}`,
    salt: fill(22),
    iterations: 600000
  }
  await rest('alice keys PUT', { method: 'PUT', path: '/keys/me', cookie: aliceCookie, body: record })
  await rest('alice keys GET', { path: '/keys/me', cookie: aliceCookie })
  await rest('bob keys GET', { path: '/keys/me', cookie: bobCookie })
  await rest('admin own cookie: keys GET', { path: '/keys/me', cookie: adminCookie, headers: ADMIN_WEB })
  await rest('admin view-as: keys GET', { path: '/keys/me', cookie: viewAsCookie, headers: ADMIN_WEB })
  await rest('admin view-as: keys PUT', { method: 'PUT', path: '/keys/me', cookie: viewAsCookie, headers: ADMIN_WEB, body: record })
  await rest('admin bearer token: keys GET', { path: '/keys/me', headers: { authorization: `Bearer ${adminMcp}` } })
  // A different public key with the marker in the wraps: the 409 answer must not echo them.
  await rest('alice keys PUT other key (409)', { method: 'PUT', path: '/keys/me', cookie: aliceCookie, body: { ...record, public_key: { ...record.public_key, x: 'C'.repeat(43) } } })
}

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
      posts: [await sealedPost('l1', `${LOCK_MARK} one`, `https://x.com/fake_user/status/${LOCK_MARK}`), await sealedPost('l2', `${LOCK_HE} שתיים`), await sealedPost('l3', `${LOCK_MARK} three`)]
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
    body: { locked: true, title: `${LOCK_MARK} token title`, posts: [{ id: 't1', text: `${LOCK_HE} token create`, embeddedTweet: `https://x.com/fake_user/status/${LOCK_MARK}` }, { id: 't2', text: `${LOCK_MARK} two` }] }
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
    const created = await rest('swap carol create', { method: 'POST', path: '/drafts', cookie, body: { title: `${SWAP_MARK} title`, posts: [{ id: 's1', text: `${SWAP_MARK} one`, embeddedTweet: `https://x.com/fake_user/status/${SWAP_MARK}` }, { id: 's2', text: `${SWAP_HE} two` }] } })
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
let failNextDraftInsert = false
// Request metrics and error events are off in the API suite; this file turns both on and restores them.
const savedEnv = { METRICS_DISABLED: process.env.METRICS_DISABLED, VERCEL_ENV: process.env.VERCEL_ENV, DRAFT_MASTER_KEY_1: process.env.DRAFT_MASTER_KEY_1 }
const captured = []
const seen = [] // [where, text] for every answer the test receives; text starts with the status code
const spies = ['log', 'warn', 'error'].map((level) =>
  vi.spyOn(console, level).mockImplementation((...args) => {
    captured.push(format(...args))
  })
)

async function answerOf(res) {
  const headers = [...res.headers].map(([key, value]) => `${key}: ${value}`).join('\n')
  return `${res.status}\n${headers}\n${await res.text()}`
}

const statusOf = (text) => Number(text.slice(0, 3))

/** Sends one REST request and keeps its answer under `where`. Returns the Response. */
async function rest(where, { method = 'GET', path, body, cookie, headers } = {}) {
  const res = await route(apiRequest(`/api${path}`, { method, body, cookie, headers }))
  seen.push([where, await answerOf(res.clone())])
  return res
}

async function mcpCall(where, bearer, method, params = {}) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${bearer}`,
    'mcp-protocol-version': MODERN,
    'mcp-method': method
  }
  if (method === 'tools/call') headers['mcp-name'] = params.name
  const body = { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } } }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) }))
  seen.push([where, await answerOf(res.clone())])
  return res
}

/** A grant for the MCP server, with its own client row. Returns the bearer token. */
async function mcpTokenFor(user, clientId, { adminUntil = null } = {}) {
  await db.pg.query(
    "insert into oauth_clients (client_id, kind, client_name, redirect_uris) values ($1, 'registered', 'Leak scan test', '{}')",
    [clientId]
  )
  const { rows } = await db.pg.query(
    'insert into oauth_grants (user_id, client_id, scope, resource, admin_until) values ($1, $2, $3, $4, $5) returning id',
    [user.id, clientId, 'drafts', MCP, adminUntil]
  )
  return (await issuePair(rows[0].id)).access_token
}

/** The caller of an elevated admin grant, for the admin tool REST routes (the guard needs adminTool set). */
async function elevatedAdmin(admin) {
  const token = await mcpTokenFor(admin, 'xtc_leak_scan_admin', { adminUntil: FUTURE })
  return { token, caller: await resolveAccess(token, MCP) }
}

const adminToolRest = (caller, toolName, method, path, body) =>
  runAs({ ...caller, adminTool: toolName }, () => rest(`admin REST ${method} ${path}`, { method, path: `${path}`, body, headers: ADMIN_WEB, cookie: undefined }))

let admin
let alice
let bob
let aliceCookie
let bobCookie
let adminCookie
let aliceMcp
let bobMcp
let adminMcp
let adminCaller
let draftEn
let draftHe
let staleStatus
let staleBody
const hits = new Set() // "METHOD /path" of every route the test called, as the router names them

// Query strings some admin reads need: the metrics series names a metric.
const QUERY_FOR = { 'GET /admin/metrics/series': '?name=requests' }

const isAdminRoute = (entry) => entry.path === '/admin' || entry.path.startsWith('/admin/')
const adminKeys = ROUTES.filter(isAdminRoute).map((entry) => `${entry.method} ${entry.path}`)

beforeAll(async () => {
  db = await setupTestDb()
  process.env.METRICS_DISABLED = '0'
  process.env.VERCEL_ENV = 'production'
  process.env.DRAFT_MASTER_KEY_1 = TEST_MASTER
  resetSealingGate()
  // A failure injected into one MCP tool: the next insert into drafts throws. Same SQL path as setupTestDb.
  setQueryImpl(async (text, params = []) => {
    if (failNextDraftInsert && /insert into drafts/i.test(text)) {
      failNextDraftInsert = false
      // A database error can carry values in its message and detail; the markers go there too.
      // A second line that starts with "at" is the case a frame filter must not pass (the logger keeps no message lines).
      const failure = new Error(`${EN} ${HE} injected failure\n    at ${EN} ${HE} injected frame`)
      failure.detail = `${EN} ${HE} failing row`
      throw failure
    }
    if (lockedParams) lockedParams.push(JSON.stringify(params, asText))
    if (markParams) markParams.push(JSON.stringify(params, asText))
    if (swapParams) swapParams.push(JSON.stringify(params, asText))
    const result = await db.pg.query(text, params)
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
  })

  admin = await db.insertUser({ github_id: ADMIN_GITHUB_ID, login: 'shaked', name: 'Owner' })
  alice = await db.insertUser({ github_id: 1, login: 'alice', name: 'Alice Example' })
  bob = await db.insertUser({ github_id: 2, login: 'bob', name: 'Bob Example' })
  aliceCookie = await db.cookieFor(alice)
  bobCookie = await db.cookieFor(bob)
  adminCookie = await db.cookieFor(admin)
  aliceMcp = await mcpTokenFor(alice, 'xtc_leak_scan_alice')
  bobMcp = await mcpTokenFor(bob, 'xtc_leak_scan_bob')
  adminMcp = await mcpTokenFor(admin, 'xtc_leak_scan_admin_mcp', { adminUntil: FUTURE })
  adminCaller = (await elevatedAdmin(admin)).caller

  // Alice: two drafts over REST. Each field starts with a marker; the embedded tweet URL carries the English one.
  const post = (id, text, embeddedTweet = null) => ({ id, text, images: [], embeddedTweet })
  const created = await rest('alice REST create', {
    method: 'POST',
    path: '/drafts',
    cookie: aliceCookie,
    body: { title: `${EN} English title`, posts: [post('p1', `${EN} English post`, `https://x.com/fake_user/status/${EN}`)] }
  })
  draftEn = (await created.json()).draft
  const createdHe = await rest('alice REST create (Hebrew)', {
    method: 'POST',
    path: '/drafts',
    cookie: aliceCookie,
    body: { title: `${HE} כותרת`, posts: [post('h1', `${HE} פוסט`)] }
  })
  draftHe = (await createdHe.json()).draft

  // Alice's MCP tools: create, thread from text, add, update.
  await mcpCall('alice MCP create_draft', aliceMcp, 'tools/call', { name: 'create_draft', arguments: { title: `${EN} MCP`, posts: [{ text: `${EN} MCP post` }] } })
  await mcpCall('alice MCP create_thread_from_text', aliceMcp, 'tools/call', { name: 'create_thread_from_text', arguments: { text: `${HE} שרשור ואז עוד` } })
  await mcpCall('alice MCP add_post', aliceMcp, 'tools/call', { name: 'add_post', arguments: { id: draftEn.id, text: `${EN} added` } })
  await mcpCall('alice MCP update_post', aliceMcp, 'tools/call', { name: 'update_post', arguments: { id: draftHe.id, post_id: 'h1', text: `${HE} changed` } })
  await rest('alice REST share', { method: 'POST', path: `/drafts/${draftEn.id}/share-tokens`, cookie: aliceCookie, body: {} })
  await rest('alice REST export', { path: `/drafts/${draftEn.id}/export?format=text`, cookie: aliceCookie })

  // Draft marks (Task 2): a mark with the English marker as its quote and the Hebrew one in its note, written, changed and read while
  // sealing is on. The quote and the note are draft text: no table, log line, query parameter or other caller's answer may hold them.
  await db.pg.query("insert into feature_flags (name, audience, value) values ('marks', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
  markParams = []
  const mark = await rest('alice REST mark create', { method: 'POST', path: `/drafts/${draftEn.id}/marks`, cookie: aliceCookie, body: { post_id: 'p1', start: 0, end: EN.length, quote: EN, kind: 'note', note: `${HE} הערה` } })
  markId = (await mark.json()).mark.id
  await rest('alice REST mark change', { method: 'PATCH', path: `/drafts/${draftEn.id}/marks/${markId}`, cookie: aliceCookie, body: { note: `${EN} changed` } })
  await rest('alice REST marks list', { path: `/drafts/${draftEn.id}/marks`, cookie: aliceCookie })
  markParamsDone = markParams
  markParams = null

  // Errors that happen: bad JSON, a stale If-Match, an injected MCP failure. Every answer is checked below,
  // except the owner's own stale-save answer, which is checked on its own.
  seen.push([
    'error: bad JSON (alice REST)',
    await answerOf(await route(apiRequest('/api/drafts', { method: 'POST', cookie: aliceCookie, headers: { 'content-type': 'application/json' }, body: `{"title":"${EN}" ` })))
  ])
  const stale = await route(apiRequest(`/api/drafts/${draftEn.id}`, { method: 'PATCH', cookie: aliceCookie, headers: { 'if-match': '"99999"' }, body: { title: `${EN} stale` } }))
  staleStatus = stale.status
  staleBody = await stale.clone().json()
  seen.push([OWNER_ONLY_ANSWERS[0], await answerOf(stale)])
  failNextDraftInsert = true
  await mcpCall('error: injected MCP failure (alice create_draft)', aliceMcp, 'tools/call', {
    name: 'create_draft',
    arguments: { title: `${EN} boom`, posts: [{ text: `${HE} boom` }] }
  })
  expect(failNextDraftInsert, 'the injected failure was used').toBe(false)

  // User B: every answer B gets about alice's drafts, over REST and MCP. Including a stale PATCH: B gets a 404, never a 412.
  await rest('bob REST get', { path: `/drafts/${draftEn.id}`, cookie: bobCookie })
  await rest('bob REST export', { path: `/drafts/${draftEn.id}/export?format=text`, cookie: bobCookie })
  await rest('bob REST patch', { method: 'PATCH', path: `/drafts/${draftHe.id}`, cookie: bobCookie, body: { title: `${HE} bob` } })
  await rest('bob REST stale patch', { method: 'PATCH', path: `/drafts/${draftEn.id}`, cookie: bobCookie, headers: { 'if-match': '"99999"' }, body: { title: `${EN} bob` } })
  await rest('bob REST share', { method: 'POST', path: `/drafts/${draftEn.id}/share-tokens`, cookie: bobCookie, body: {} })
  await mcpCall('bob MCP get_draft', bobMcp, 'tools/call', { name: 'get_draft', arguments: { id: draftEn.id } })
  await mcpCall('bob MCP update_post', bobMcp, 'tools/call', { name: 'update_post', arguments: { id: draftHe.id, post_id: 'h1', text: `${EN} bob` } })
  await mcpCall('bob MCP export_draft', bobMcp, 'tools/call', { name: 'export_draft', arguments: { id: draftEn.id } })
  await rest('bob REST marks list', { path: `/drafts/${draftEn.id}/marks`, cookie: bobCookie })
  await rest('bob REST mark create', { method: 'POST', path: `/drafts/${draftEn.id}/marks`, cookie: bobCookie, body: { post_id: 'p1', start: 0, end: EN.length, quote: EN, kind: 'hebrew' } })
  await rest('bob REST mark change', { method: 'PATCH', path: `/drafts/${draftEn.id}/marks/${markId}`, cookie: bobCookie, body: { note: `${HE} bob` } })
  await rest('bob REST marks resolve', { method: 'POST', path: `/drafts/${draftEn.id}/marks/resolve`, cookie: bobCookie, body: { ids: [markId] } })

  // Admin "view as": start (website only), the list under view-as (both halves of the published filter), one draft
  // (refused by design), and a stale PATCH under view-as. Only the owner's own request gets a 412.
  const viewAs = await rest('admin REST view-as start', {
    method: 'POST',
    path: '/admin/view-as',
    cookie: adminCookie,
    headers: ADMIN_WEB,
    body: { user_id: alice.id, reason: 'leak scan fake reason' }
  })
  hits.add('POST /admin/view-as')
  expect(viewAs.status, 'view-as starts for the fake user').toBe(200)
  const viewAsCookie = `${adminCookie}; ${viewAs.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')}`
  for (const published of ['false', 'true']) {
    await rest(`admin REST GET /drafts (view as, published=${published})`, { path: `/drafts?published=${published}`, cookie: viewAsCookie, headers: ADMIN_WEB })
  }
  await rest('admin view-as: one draft', { path: `/drafts/${draftEn.id}`, cookie: viewAsCookie, headers: ADMIN_WEB })
  // #385: the outline answers counts with no preview (200); the export is refused (403).
  for (const draft of [draftEn, draftHe]) {
    await rest('admin view-as: outline', { path: `/drafts/${draft.id}/outline`, cookie: viewAsCookie, headers: ADMIN_WEB })
    await rest('admin view-as: export', { path: `/drafts/${draft.id}/export?format=text`, cookie: viewAsCookie, headers: ADMIN_WEB })
  }
  await rest('admin view-as: marks list', { path: `/drafts/${draftEn.id}/marks`, cookie: viewAsCookie, headers: ADMIN_WEB })
  await rest('admin own cookie: marks list', { path: `/drafts/${draftEn.id}/marks`, cookie: adminCookie, headers: ADMIN_WEB })
  await rest('admin view-as: stale patch', { method: 'PATCH', path: `/drafts/${draftEn.id}`, cookie: viewAsCookie, headers: { ...ADMIN_WEB, 'if-match': '"99999"' }, body: { title: `${EN} viewed` } })

  // The revision routes (#378): alice reads her own history (owner answers, not scanned for the marker). Every other caller
  // gets no text: bob 404, the admin's own cookie 404, view-as 403, an MCP bearer on REST 401. The error answers (404 and a
  // 400 that carries the marker in `against`) are scanned with the other errors.
  for (const draft of [draftEn, draftHe]) {
    await rest('alice REST revisions list', { path: `/drafts/${draft.id}/revisions`, cookie: aliceCookie })
    await rest('alice REST revision read', { path: `/drafts/${draft.id}/revisions/1`, cookie: aliceCookie })
    await rest('alice REST revision read against current', { path: `/drafts/${draft.id}/revisions/1?against=current`, cookie: aliceCookie })
    await rest('bob REST revisions list', { path: `/drafts/${draft.id}/revisions`, cookie: bobCookie })
    await rest('bob REST revision read', { path: `/drafts/${draft.id}/revisions/1`, cookie: bobCookie })
    await rest('bob REST revision read against current', { path: `/drafts/${draft.id}/revisions/1?against=current`, cookie: bobCookie })
    await rest('admin own cookie: revisions list', { path: `/drafts/${draft.id}/revisions`, cookie: adminCookie, headers: ADMIN_WEB })
    await rest('admin own cookie: revision read', { path: `/drafts/${draft.id}/revisions/1`, cookie: adminCookie, headers: ADMIN_WEB })
    await rest('admin view-as: revisions list', { path: `/drafts/${draft.id}/revisions`, cookie: viewAsCookie, headers: ADMIN_WEB })
    await rest('admin view-as: revision read', { path: `/drafts/${draft.id}/revisions/1?against=current`, cookie: viewAsCookie, headers: ADMIN_WEB })
    await rest('admin bearer token: revisions list', { path: `/drafts/${draft.id}/revisions`, headers: { authorization: `Bearer ${adminMcp}` } })
    await rest('admin bearer token: revision read', { path: `/drafts/${draft.id}/revisions/1`, headers: { authorization: `Bearer ${adminMcp}` } })
  }
  await rest('error: revision not found (alice REST)', { path: `/drafts/${draftEn.id}/revisions/99999`, cookie: aliceCookie })
  for (const [draft, marker, name] of [[draftEn, EN, 'English'], [draftHe, HE, 'Hebrew']]) {
    await rest(`error: revision bad against (alice REST, ${name} marker in the query)`, { path: `/drafts/${draft.id}/revisions/1?against=${encodeURIComponent(marker)}`, cookie: aliceCookie })
  }
  await rest('error: revision bad limit (alice REST, marker in the query)', { path: `/drafts/${draftEn.id}/revisions?limit=${encodeURIComponent(HE)}`, cookie: aliceCookie })

  await restoreCalls(viewAsCookie)
  await keyCalls(viewAsCookie)
  await revisionToolCalls()
  await lockedCalls(viewAsCookie)
  await swapCalls()

  // Every admin REST route the router has, called once through the website surface as the admin. GET of one user
  // uses alice's id; a route that changes a user or a flag gets the nil id (no user, no change); metrics series names a metric (requests).
  const bodyFor = { 'POST /admin/flags': {}, 'POST /admin/users/:id/suspend': {}, 'POST /admin/users/:id/unsuspend': {}, 'POST /admin/users/:id/delete': {} }
  for (const entry of ROUTES.filter(isAdminRoute)) {
    const key = `${entry.method} ${entry.path}`
    if (hits.has(key)) continue // the view-as start, above
    const id = entry.method === 'GET' ? alice.id : NIL
    const path = entry.path.replace(':id', id) + (QUERY_FOR[key] ?? '')
    const res = await rest(`admin REST ${entry.method} ${path}`, { method: entry.method, path, cookie: adminCookie, headers: ADMIN_WEB, body: bodyFor[key] })
    // The router's own "Not found" means the call never reached a handler: that is not coverage.
    if (res.status === 404 && seen.at(-1)[1].includes('"Not found"')) throw new Error(`${key} fell through to the router's 404`)
    hits.add(key)
  }

  // The same admin reads through the tool guard (adminTool set), for every admin tool REST mapping.
  for (const [toolName, keys] of Object.entries(ADMIN_REST_ROUTES)) {
    for (const key of keys) {
      const method = key.split(' ')[0]
      const pattern = key.slice(key.indexOf(' ') + 1)
      const path = pattern.replace(NIL, method === 'GET' ? alice.id : NIL) + (QUERY_FOR[key] ?? '')
      await adminToolRest(adminCaller, toolName, method, path, method === 'GET' ? undefined : {})
    }
  }

  // Every admin MCP tool, as the admin. The three that change a user get the nil id; metrics series names a metric (requests).
  for (const tool of ADMIN_TOOLS) {
    const args =
      tool.name === 'admin_get_user'
        ? { id: alice.id }
        : ['admin_suspend_user', 'admin_unsuspend_user', 'admin_delete_user'].includes(tool.name)
          ? { id: NIL }
          : tool.name === 'admin_metrics_series'
            ? { name: 'requests' }
            : {}
    await mcpCall(`admin MCP ${tool.name}`, adminMcp, 'tools/call', { name: tool.name, arguments: args })
  }

  // Metrics are written in the background: wait for them, so the table scan and the admin answers see them.
  await flushMetrics()
}, 20000)

afterAll(() => {
  for (const spy of spies) spy.mockRestore()
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  resetSealingGate()
})

describe('plaintext leak scan (issue #384)', () => {
  it('no captured console.log, warn or error line holds a piece of a marker', () => {
    expect(captured.length).toBeGreaterThan(0)
    expect(leaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
  })

  it('no answer user B gets holds a piece of a marker', () => {
    const bobAnswers = seen.filter(([where]) => where.startsWith('bob '))
    expect(bobAnswers.length).toBeGreaterThan(0)
    expect(leaksIn(bobAnswers)).toEqual([])
  })

  it('user B gets 404 on every REST draft call, and an error result on every MCP call (not an empty success)', () => {
    const rests = seen.filter(([where]) => where.startsWith('bob REST '))
    expect(rests.length).toBeGreaterThan(0)
    expect(rests.map(([where, text]) => [where, statusOf(text)])).toEqual(rests.map(([where]) => [where, 404]))
    const mcps = seen.filter(([where]) => where.startsWith('bob MCP '))
    expect(mcps.length).toBeGreaterThan(0)
    for (const [where, text] of mcps) expect(text, where).toContain('"isError":true')
  })

  it('no error answer holds a piece of a marker, except the owner-only stale-save answer', () => {
    const errors = seen.filter(([where]) => where.startsWith('error:') && !OWNER_ONLY_ANSWERS.includes(where))
    expect(errors).toHaveLength(10)
    expect(leaksIn(errors)).toEqual([])
  })

  it('the stale-save answer is a 412 with the owner\'s draft, and no other caller gets a 412 with a draft', () => {
    expect(staleStatus).toBe(412)
    expect(staleBody.draft.id).toBe(draftEn.id)
    const others = seen.filter(([where]) => where === 'bob REST stale patch' || where === 'admin view-as: stale patch')
    expect(others).toHaveLength(2)
    for (const [where, text] of others) expect(statusOf(text), where).not.toBe(412)
    expect(leaksIn(others)).toEqual([])
  })

  it('the marks routes answer the owner (201, 200, 200) and everyone else with no text: bob 404, the admin\'s own cookie 404, view-as 403 (docs/plans/draft-marks.md I3, I6)', () => {
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('alice REST mark')).toEqual([201, 200, 200]) // create, change, list
    expect(status('bob REST mark')).toEqual([404, 404, 404, 404])
    expect(status('admin own cookie: marks')).toEqual([404])
    expect(status('admin view-as: marks')).toEqual([403])
    const others = seen.filter(([where]) => /^(bob REST mark|admin view-as: marks|admin own cookie: marks)/.test(where))
    expect(others).toHaveLength(6)
    expect(leaksIn(others)).toEqual([])
  })

  it('the mark is stored sealed and reads back plain to its owner (a control), and no query parameter of the mark calls holds a piece of a marker', async () => {
    const { rows } = await db.pg.query('select quote, note from draft_marks where id = $1', [markId])
    expect(rows).toHaveLength(1)
    expect(looksSealed(rows[0].quote)).toBe(true)
    expect(looksSealed(rows[0].note)).toBe(true)
    const own = seen.find(([where]) => where === 'alice REST marks list')[1]
    expect(own).toContain(EN) // a control: the owner reads the quote and the changed note in plain text
    expect(own).not.toContain('xenc1:')
    expect(markParamsDone.length).toBeGreaterThan(5)
    expect(leaksIn(markParamsDone.map((text, index) => [`mark query parameters ${index}`, text]))).toEqual([])
  })

  it('the revision routes answer the owner with 200 and everyone else with no text (#378)', () => {
    const own = seen.filter(([where]) => where.startsWith('alice REST revision'))
    expect(own).toHaveLength(6)
    expect(own.map(([where, text]) => [where, statusOf(text)]).filter(([, status]) => status !== 200)).toEqual([])
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('admin own cookie: revision')).toEqual([404, 404, 404, 404])
    expect(status('admin view-as: revision')).toEqual([403, 403, 403, 403])
    expect(status('admin bearer token: revision')).toEqual([401, 401, 401, 401])
    expect(status('error: revision')).toEqual([404, 400, 400, 400])
  })

  it('view-as answers the outline with counts (200) and refuses the export (403) (#385)', () => {
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('admin view-as: outline')).toEqual([200, 200])
    expect(status('admin view-as: export')).toEqual([403, 403])
  })

  it('the restore route answers the owner with 200 (412 for a stale tag) and everyone else with no text (#379)', () => {
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('alice REST restore')).toEqual([200, 200])
    expect(status('error: stale restore')).toEqual([412])
    expect(status('bob REST restore')).toEqual([404, 404])
    expect(status('admin own cookie: restore')).toEqual([404, 404])
    expect(status('admin view-as: restore')).toEqual([403, 403])
    expect(status('admin bearer token: restore')).toEqual([401, 401])
    expect(status('error: restore not found')).toEqual([404])
    expect(status('error: restore bad seq')).toEqual([404, 404])
  })

  it('the revision tools answer the owner and give everyone else an error with no text (#380)', () => {
    const mcps = (prefix) => seen.filter(([where]) => where.startsWith(prefix))
    expect(mcps('alice MCP list_revisions')).toHaveLength(2)
    for (const [where, text] of mcps('alice MCP ')) if (!where.includes('restore')) expect(text, where).not.toContain('"isError":true')
    for (const prefix of ['bob MCP list_revisions', 'bob MCP get_revision', 'bob MCP restore_revision', 'admin bearer MCP ', 'admin view-as MCP ']) {
      const answers = mcps(prefix)
      expect(answers.length, prefix).toBeGreaterThan(0)
      for (const [where, text] of answers) expect(text, where).toContain('"isError":true')
    }
    expect(mcps('error: stale revision tool (alice MCP)')[0][1]).toContain('"isError":true')
  })

  it('no admin answer holds a piece of a marker: REST, MCP and "view as"', () => {
    const adminAnswers = seen.filter(([where]) => where.startsWith('admin'))
    expect(adminAnswers.length).toBeGreaterThan(0)
    expect(leaksIn(adminAnswers)).toEqual([])
  })

  it('admin reads answer 200, so the scan reads real answers (view-as list included)', () => {
    const reads = seen.filter(([where]) => where.startsWith('admin REST GET '))
    expect(reads.length).toBeGreaterThan(0)
    expect(reads.map(([where, text]) => [where, statusOf(text)]).filter(([, status]) => status !== 200)).toEqual([])
  })

  it('the calls cover every admin route the router has, and every admin tool', () => {
    expect(adminKeys.length).toBeGreaterThan(0)
    expect([...hits].sort()).toEqual(expect.arrayContaining([...adminKeys].sort()))
    const called = new Set(seen.filter(([where]) => where.startsWith('admin MCP ')).map(([where]) => where.slice('admin MCP '.length)))
    expect([...called].sort()).toEqual(ADMIN_TOOLS.map((tool) => tool.name).sort())
  })

  it('each admin POST reached its handler: a validation or not-found answer from the handler, not the router', () => {
    const answer = (where) => seen.find(([w]) => w.startsWith('admin REST POST ') && w.endsWith(where))?.[1] ?? ''
    expect(answer('/suspend')).toContain('confirm_login')
    expect(answer('/delete')).toContain('User not found')
    expect(answer('/admin/flags')).toContain('name must be one of')
    expect(answer('/admin/flags')).not.toContain('"Not found"')
  })

  it('alice\'s drafts hold both markers sealed with the server key: they open to the markers (a control: the text is there)', async () => {
    const { rows } = await db.pg.query('select * from drafts where user_id = $1 and not locked', [alice.id])
    expect(rows.length).toBeGreaterThan(1)
    for (const row of rows) {
      expect(looksSealed(row.title), row.id).toBe(true)
      for (const post of row.posts) expect(looksSealed(post.text), row.id).toBe(true)
    }
    const opened = JSON.stringify(await Promise.all(rows.map((row) => openDraft({ uid: alice.id }, row))))
    expect(opened).toContain(EN)
    expect(opened).toContain(HE)
  })

  it('the revision tables hold the sealed values the trigger copied: every title and post text of alice\'s plain drafts is sealed (#375)', async () => {
    const { rows } = await db.pg.query('select r.title from draft_revisions r join drafts d on d.id = r.draft_id where d.user_id = $1 and not d.locked and r.title is not null', [alice.id])
    const { rows: bodies } = await db.pg.query('select v.body from draft_post_versions v join drafts d on d.id = v.draft_id where d.user_id = $1 and not d.locked and v.body is not null', [alice.id])
    expect(rows.length).toBeGreaterThan(0)
    expect(bodies.length).toBeGreaterThan(0)
    for (const row of rows) expect(looksSealed(row.title)).toBe(true)
    for (const { body } of bodies) expect(looksSealed(body.text)).toBe(true)
  })

  it('no log line, error answer or admin answer holds a sealed `xenc1:` value (H13b)', () => {
    const answers = seen.filter(([where]) => where.startsWith('error:') || where.startsWith('admin'))
    expect(answers.length).toBeGreaterThan(10)
    expect(answers.filter(([, text]) => text.includes('xenc1:')).map(([where]) => where)).toEqual([])
    expect(captured.filter((line) => line.includes('xenc1:'))).toEqual([])
  })

  it('no table holds a piece of a marker, the draft and revision tables included (H13b)', async () => {
    const { rows: tables } = await db.pg.query(
      "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name"
    )
    const names = tables.map((row) => row.table_name)
    expect(names.length).toBeGreaterThan(1)
    const leaks = []
    for (const name of names) {
      const { rows } = await db.pg.query(`select * from "${name}"`)
      leaks.push(...leaksIn([[`table ${name}`, JSON.stringify(rows, asText)]]))
    }
    expect(leaks).toEqual([])
  })

  it('the scan fails when a marker is logged (a fake console.error, then removed from the captured lines)', () => {
    console.error(`fake log line ${EN}`)
    const line = captured.at(-1)
    expect(leaksIn([['console line (fake)', line]])).not.toEqual([])
    captured.splice(captured.indexOf(line), 1)
    expect(leaksIn(captured.map((text, index) => [`console line ${index}`, text]))).toEqual([])
  })

  it('the key record (#393): only the owner\'s own PUT and GET hold a piece of the key marker; no other answer and no log line does', () => {
    const owner = seen.filter(([where]) => OWNER_KEY_ANSWERS.includes(where))
    expect(owner).toHaveLength(2)
    expect(owner.map(([, text]) => statusOf(text))).toEqual([201, 200])
    expect(keyLeaksIn(owner).length).toBeGreaterThan(0) // a control: the scan sees the marker where it belongs
    const others = seen.filter(([where]) => !OWNER_KEY_ANSWERS.includes(where))
    expect(others.length).toBeGreaterThan(40)
    expect(keyLeaksIn(others)).toEqual([])
    expect(keyLeaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
  })

  it('the key routes answer everyone but the owner with no record (#393)', () => {
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('bob keys GET')).toEqual([404])
    expect(status('admin own cookie: keys GET')).toEqual([404])
    expect(status('admin view-as: keys')).toEqual([403, 403])
    expect(status('admin bearer token: keys GET')).toEqual([401])
    expect(status('alice keys PUT other key')).toEqual([409])
  })

  it('the key table holds the key marker (a control), and no other table does', async () => {
    const { rows } = await db.pg.query('select * from user_keys')
    expect(keyLeaksIn([['table user_keys', JSON.stringify(rows)]]).length).toBeGreaterThan(0)
    const { rows: tables } = await db.pg.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
    const leaks = []
    for (const { table_name: name } of tables.filter((t) => t.table_name !== 'user_keys')) {
      const { rows: data } = await db.pg.query(`select * from "${name}"`)
      leaks.push(...keyLeaksIn([[`table ${name}`, JSON.stringify(data, asText)]]))
    }
    expect(leaks).toEqual([])
  })
})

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
    expect(lockLeaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
  })

  it('no table holds a piece of the locked marker, the draft and revision tables included', async () => {
    const { rows: tables } = await db.pg.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
    const leaks = []
    for (const { table_name: name } of tables) {
      const { rows } = await db.pg.query(`select * from "${name}"`)
      leaks.push(...lockLeaksIn([[`table ${name}`, JSON.stringify(rows, asText)]]))
    }
    expect(leaks).toEqual([])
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
    const { rows: tables } = await db.pg.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
    const leaks = []
    for (const { table_name: name } of tables) {
      const { rows } = await db.pg.query(`select * from "${name}"`)
      leaks.push(...swapLeaksIn([[`table ${name}`, JSON.stringify(rows, asText)]]))
    }
    expect(leaks).toEqual([])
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
