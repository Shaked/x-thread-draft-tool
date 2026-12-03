// @vitest-environment node
// #397 (E273 task H17): share links of a locked draft. The test plays the browser: it opens the draft with the private key,
// encrypts a snapshot with a share key (src/utils/lockedShare.js) and uploads only the ciphertext.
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
import { createApiToken } from '../../server/tokens.js'
import { PRIVATE_LINK, PRIVATE_LINK_CREATE } from '../../server/locked-drafts.js'
import { ShareKeyError, decryptSnapshot, encryptSnapshot, newShareKey, openedSnapshot } from '../../src/utils/lockedShare.js'
import { postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

let db
let carol
let dave
let carolCookie
let daveCookie
let carolToken
let key // carol's key pair: the private key stays in the test, as it stays in the browser

beforeAll(async () => {
  db = await setupTestDb()
  await db.reset()
  carol = await db.insertUser({ github_id: 3, login: 'carol' })
  dave = await db.insertUser({ github_id: 4, login: 'dave' })
  carolCookie = await db.cookieFor(carol)
  daveCookie = await db.cookieFor(dave)
  carolToken = (await createApiToken(carol.id, { name: 't', expiresInDays: 1, via: 'web' })).token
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

const publicGet = (path) => route(apiRequest(`/api${path}`, { method: 'GET' }))

/** What the browser does for Share on a locked draft: read the sealed draft, open it, encrypt a snapshot, upload the ciphertext. */
async function browserShare(draft, options = {}) {
  const sealed = (await (await call(`/drafts/${draft.id}`)).json()).draft
  const shareKey = newShareKey()
  const snapshot = await encryptSnapshot(shareKey, await openedSnapshot(sealed, key.priv))
  const res = await call(`/drafts/${draft.id}/share-tokens`, { method: 'POST', body: { ...options, snapshot } })
  return { res, key: shareKey, snapshot }
}

describe('share links of a locked draft (#397)', () => {
  it('the browser makes a link with a snapshot; the page decrypts it with the key, the server holds ciphertext only', async () => {
    const draft = await makeLocked(['shared locked words', 'second shared words'], 'Shared title')
    const { res, key: shareKey, snapshot } = await browserShare(draft)
    expect(res.status).toBe(201)
    const { token } = await res.json()
    expect(JSON.stringify(snapshot)).not.toMatch(/shared locked words|Shared title/)
    // The stored row and the sealed read hold no plain text.
    const stored = await db.pg.query('select snapshot from share_tokens where token = $1', [token])
    expect(JSON.stringify(stored.rows[0].snapshot)).not.toMatch(/shared locked words|Shared title/)
    const read = await publicGet(`/share/${token}?format=sealed`)
    expect(read.status).toBe(200)
    const body = await read.json()
    expect(body.locked).toBe(true)
    expect(body.view_notice).toBe(false)
    expect(JSON.stringify(body)).not.toMatch(/shared locked words|Shared title|"sealed"|"epk"/)
    expect(await decryptSnapshot(shareKey, body.snapshot)).toEqual({
      title: 'Shared title',
      posts: [{ id: 'p1', text: 'shared locked words', embeddedTweet: null }, { id: 'p2', text: 'second shared words', embeddedTweet: null }]
    })
  })

  it('a wrong key, a missing key or a damaged snapshot does not open', async () => {
    const draft = await makeLocked()
    const { res, key: shareKey, snapshot } = await browserShare(draft, { one_time: false })
    expect(res.status).toBe(201)
    await expect(decryptSnapshot(newShareKey(), snapshot)).rejects.toBeInstanceOf(ShareKeyError)
    await expect(decryptSnapshot(undefined, snapshot)).rejects.toBeInstanceOf(ShareKeyError)
    await expect(decryptSnapshot('short', snapshot)).rejects.toBeInstanceOf(ShareKeyError)
    await expect(decryptSnapshot(shareKey, { ...snapshot, c: `${snapshot.c.slice(0, -4)}AAAA` })).rejects.toBeInstanceOf(ShareKeyError)
  })

  it('the .md and html answers are 410 "This draft is private" and do not use a one-time link up', async () => {
    const draft = await makeLocked()
    const { token } = await (await browserShare(draft)).res.json()
    for (const path of [`/share/${token}.md`, `/share/${token}`, `/share/${token}.html`, `/share/${token}?format=html`]) {
      const res = await publicGet(path)
      expect(res.status).toBe(410)
      expect(await res.text()).toContain('This draft is private. Open the link in a browser.')
    }
    expect((await (await publicGet(`/share/${token}.md`)).text())).toBe(PRIVATE_LINK)
    // The link is still good for the browser page once, then it is used up.
    expect((await publicGet(`/share/${token}?format=sealed`)).status).toBe(200)
    expect((await publicGet(`/share/${token}?format=sealed`)).status).toBe(410)
    expect(await (await publicGet(`/share/${token}.md`)).text()).toContain('expired or was already used')
  })

  it('a reusable link can be read again; a stopped link is gone', async () => {
    const draft = await makeLocked()
    const { token } = await (await browserShare(draft, { one_time: false })).res.json()
    expect((await publicGet(`/share/${token}?format=sealed`)).status).toBe(200)
    expect((await publicGet(`/share/${token}?format=sealed`)).status).toBe(200)
    expect((await call(`/drafts/${draft.id}/share-tokens/${token}`, { method: 'DELETE' })).status).toBe(204)
    expect((await publicGet(`/share/${token}?format=sealed`)).status).toBe(410)
    expect(await (await publicGet(`/share/${token}.md`)).text()).toContain('expired or was already used')
  })

  it('a link of a normal draft is unchanged and has no sealed answer', async () => {
    const created = await (await call('/drafts', { method: 'POST', body: { title: 'Open', posts: [{ id: 'a', text: 'open words' }] } })).json()
    const { token } = await (await call(`/drafts/${created.draft.id}/share-tokens`, { method: 'POST', body: { one_time: false } })).json()
    expect((await publicGet(`/share/${token}?format=sealed`)).status).toBe(410)
    const md = await publicGet(`/share/${token}.md`)
    expect(md.status).toBe(200)
    expect(await md.text()).toContain('open words')
  })

  it('only the browser makes it: a token or an AI app gets 409 or 403, and a snapshot on a normal draft is 400', async () => {
    const draft = await makeLocked()
    const noSnapshot = await call(`/drafts/${draft.id}/share-tokens`, { method: 'POST', body: {} })
    expect(noSnapshot.status).toBe(409)
    expect((await noSnapshot.json()).error).toBe(PRIVATE_LINK_CREATE)
    const snapshot = await encryptSnapshot(newShareKey(), { title: '', posts: [] })
    expect((await asToken(`/drafts/${draft.id}/share-tokens`, { method: 'POST', body: { snapshot } })).status).toBe(403)
    expect((await asToken(`/drafts/${draft.id}/share-tokens`, { method: 'POST', body: {} })).status).toBe(409)
    const normal = await (await call('/drafts', { method: 'POST', body: { title: 'N', posts: [{ id: 'a', text: 'n' }] } })).json()
    expect((await call(`/drafts/${normal.draft.id}/share-tokens`, { method: 'POST', body: { snapshot } })).status).toBe(400)
    for (const bad of [{ v: 2, n: snapshot.n, c: snapshot.c }, { v: 1, n: 'x', c: snapshot.c }, { v: 1, n: snapshot.n, c: 'not base64!' }, { v: 1, n: snapshot.n }, { v: 1, n: snapshot.n, c: snapshot.c, title: 'plain title' }, 'text']) {
      expect((await call(`/drafts/${draft.id}/share-tokens`, { method: 'POST', body: { snapshot: bad } })).status).toBe(400)
    }
    // Another user's draft is a 404, whatever the body.
    expect((await call(`/drafts/${draft.id}/share-tokens`, { method: 'POST', body: { snapshot }, cookie: daveCookie })).status).toBe(404)
  })

  it('says view_notice true when the owner records views, and false when not', async () => {
    const draft = await makeLocked()
    const { token } = await (await browserShare(draft, { one_time: false })).res.json()
    expect((await (await publicGet(`/share/${token}?format=sealed`)).json()).view_notice).toBe(false)
    await db.pg.query("update users set ui_flags = coalesce(ui_flags, '{}'::jsonb) || '{\"share_views\":\"on\"}'::jsonb where id = $1", [carol.id])
    try {
      expect((await (await publicGet(`/share/${token}?format=sealed`)).json()).view_notice).toBe(true)
    } finally {
      await db.pg.query("update users set ui_flags = ui_flags - 'share_views' where id = $1", [carol.id])
    }
  })
})
