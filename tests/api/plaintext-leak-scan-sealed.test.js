// @vitest-environment node
// Plan H10 (issue #384): the plain text the server or the browser seals never reaches the logs, any answer, a query parameter, any table
// or a stored file. Here: the drafts a token and an AI app write as locked (#394 PR B), and a plain draft the owner locks (#400).
// What every surface does with a locked draft is in plaintext-leak-scan-locked.test.js; one file with both ran over the time limit
// of a test file on slow runners. The admin sweep runs last, so the scans cover the admin answers too. All data here is fake.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://blob.test/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false }))
}))
// #394 PR B: images from a URL are fetched by a fake; its bytes carry the locked marker (sealedWriteCalls sets it).
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { imageInfo, openBytes, openJson, postInfo, titleInfo } from '../../src/utils/sealedBox.js'
import { deleteBlobUrls, listBlobPrefix, putBlob } from '../../server/blob.js'
import { fetchRemoteImage } from '../../server/remote-image.js'
import { makePng, pngChunk } from './helpers/images.js'
import { sealRows } from '../../src/utils/lockDraft.js'
import { adminSweep, asText, captured, isPosthogReport, mcpCall, randomTag, rest, scanFor, seen, startLeakScan, startViewAs, statusOf, stopLeakScan, tableTexts } from './helpers/leak-scan.js'
import { addCarol, aliceCalls, describeTheRest } from './helpers/leak-scan-locked.js'

// The locked marker: only in the plain text the token and the AI app send, which the server seals at once.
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
const SWAP_STORE = 'https://leakscan.private.blob.vercel-storage.com/'
let swapDraftId
let swapFile // the plain image file of that draft
let swapOrphan // a plain file of that draft that no row uses
let swapSeenFrom // answers from this index on came after the lock
let swapParams = null
let swapParamsDone = []
const sealedDrafts = [] // the locked drafts an API token and an AI app made with plain text, sealed by the server
let carolCookie
let carolMcp
let carolKey
// #394 PR B (security review of PR 722): every query parameter sent while apps and tokens write locked drafts. The plain text
// must reach no query: a database's parameter or slow-query log would keep it. null when not capturing.
let sealedParams = null
let sealedParamsDone = []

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
  const cookie = carolCookie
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

function onQuery(_text, params) {
  if (sealedParams) sealedParams.push(JSON.stringify(params, asText))
  if (swapParams) swapParams.push(JSON.stringify(params, asText))
}

beforeAll(async () => {
  const world = await startLeakScan({ onQuery })
  db = world.db
  await aliceCalls(world)
  const { token, ...made } = await addCarol(db)
  ;({ carolCookie, carolMcp, carolKey } = made)
  await startViewAs(world)
  sealedParams = []
  await sealedWriteCalls(token)
  sealedParamsDone = sealedParams
  sealedParams = null
  await swapCalls()
  await adminSweep(world)
}, 20000)

afterAll(stopLeakScan)

describe('plaintext leak scan: locked drafts written in plain text by a token and an AI app (#394 PR B)', () => {
  const sealed = () => seen.filter(([where]) => where.startsWith('locked '))

  it('the calls ran and answered as expected', () => {
    const status = (where) => statusOf(seen.find(([w]) => w === where)[1])
    // #394 PR B: the sealed writes answered as a write does, and the refusals as refusals.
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

  it('no answer, query parameter, log line or table holds a piece of the locked marker', async () => {
    expect(sealed().length).toBeGreaterThan(15)
    expect(lockLeaksIn(seen)).toEqual([])
    // create, update_post, update_draft (title), add_post, images from a URL, and the refused calls, over REST and MCP.
    expect(sealedParamsDone.length).toBeGreaterThan(25)
    expect(lockLeaksIn(sealedParamsDone.map((params, i) => [`query parameters ${i}`, params]))).toEqual([])
    expect(captured.filter(isPosthogReport).length, 'the reports to PostHog are scanned too').toBeGreaterThan(0)
    expect(lockLeaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
    expect(lockLeaksIn(await tableTexts())).toEqual([])
  })

  it('the drafts a token and an AI app wrote in plain text hold every marker sealed: it opens with the key (a control)', async () => {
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

  it('every image file stored for a locked draft is sealed: no stored file holds a piece of the marker, and each opens', async () => {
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

  it('no answer holds a ciphertext of these drafts: a token and an AI app get the structure', async () => {
    const { rows } = await db.pg.query(
      `select d.title, d.posts, (select jsonb_agg(v.body) from draft_post_versions v where v.draft_id = d.id) as bodies from drafts d where d.id = any($1::uuid[])`,
      [sealedDrafts]
    )
    expect(rows).toHaveLength(2)
    const ciphers = rows.flatMap((row) => [JSON.parse(row.title).c, ...[...row.posts, ...row.bodies].filter(Boolean).map((post) => post.sealed.c)]).map((c) => c.slice(0, 24))
    expect(ciphers.length).toBeGreaterThan(6)
    expect(seen.flatMap(([where, text]) => ciphers.filter((c) => text.includes(c)).map(() => where))).toEqual([])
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

describeTheRest()
