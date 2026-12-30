// @vitest-environment node
// Plan H10 (issue #384), a locked draft (#394): its plain text never reaches the logs, any answer, a query parameter or any table. The drafts
// that a token or an AI app writes as locked, and a draft locked later, are in plaintext-leak-scan-sealed.test.js, the other drafts in plaintext-leak-scan.test.js.
// All share helpers/leak-scan.js.
// The admin sweep runs after the locked drafts are written, so the scans cover the admin answers too. All data here is fake.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://blob.test/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false }))
}))

import { openJson, postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { ADMIN_WEB, adminSweep, asText, captured, isPosthogReport, mcpCall, randomTag, rest, scanFor, seen, startLeakScan, startViewAs, statusOf, stopLeakScan, tableTexts } from './helpers/leak-scan.js'
import { addCarol, aliceCalls, describeTheRest } from './helpers/leak-scan-locked.js'

// #394: a locked draft. Its own marker, sealed in the test as the browser seals it; the server only ever holds ciphertext.
// So the marker must be absent from every table (the draft tables too), every log line and every answer, the owner's
// browser answers included. Answers to anyone but the browser must not hold the ciphertext either (structure only).
const LOCK_MARK = `SEALEDTXT-${randomTag()}` // no 6-character piece in common with the other markers
const LOCK_HE = `נעול-${randomTag()}`
const lockLeaksIn = scanFor(LOCK_MARK, LOCK_HE)
let carolKey
let lockedDraft
let carolMcp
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
  const { carolCookie, token, ...made } = await addCarol(db)
  ;({ carolMcp, carolKey } = made)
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
  lockedParamsDone = lockedParams
  lockedParams = null
  // Everyone else: user B, the admin's own cookie and bearer, view-as.
  await rest('locked bob get', { path, cookie: bobCookie })
  await rest('locked admin own cookie get', { path, cookie: adminCookie, headers: ADMIN_WEB })
  await mcpCall('locked admin bearer MCP get_draft', adminMcp, 'tools/call', { name: 'get_draft', arguments: { id } })
  await rest('locked admin view-as list', { path: '/drafts?published=true', cookie: viewAsCookie, headers: ADMIN_WEB })
}

let db
let bobCookie
let adminCookie
let adminMcp

function onQuery(_text, params) {
  if (lockedParams) lockedParams.push(JSON.stringify(params, asText))
}

beforeAll(async () => {
  const world = await startLeakScan({ onQuery })
  ;({ db, bobCookie, adminCookie, adminMcp } = world)
  await aliceCalls(world)
  await lockedCalls(await startViewAs(world))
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
    // #394 PR B: a new post in plain text is sealed by the server.
    expect(status('locked carol token add post (sealed)')).toBe(200)
  })

  it('no answer holds a piece of the locked marker: not the owner\'s browser, not an AI app, not anyone else', () => {
    expect(locked().length).toBeGreaterThan(30)
    expect(lockLeaksIn(seen)).toEqual([])
  })

  it('no query parameter holds a piece of the locked marker while apps and tokens write locked drafts (#394 PR B)', () => {
    // The reads, the edits (a post, a title, a new, moved or removed post, restore, publish) and the refused calls, over REST and MCP.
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

  it('no answer but the browser\'s holds a ciphertext of the locked draft (AI apps, tokens and others get the structure)', async () => {
    const { rows } = await db.pg.query(
      `select d.title, d.posts, (select jsonb_agg(v.body) from draft_post_versions v where v.draft_id = d.id) as bodies from drafts d where d.id = any($1::uuid[])`,
      [[lockedDraft.id]]
    )
    expect(rows).toHaveLength(1)
    const ciphers = rows.flatMap((row) => [...(row.title ? [JSON.parse(row.title).c] : []), ...[...row.posts, ...row.bodies].filter(Boolean).map((post) => post.sealed.c)]).map((c) => c.slice(0, 24))
    const others = seen.filter((entry) => !browser(entry))
    const hits = others.flatMap(([where, text]) => ciphers.filter((c) => text.includes(c)).map(() => where))
    expect(hits).toEqual([])
    expect(seen.filter(browser).some(([, text]) => ciphers.some((c) => text.includes(c)))).toBe(true) // a control
  })
})

describeTheRest()
