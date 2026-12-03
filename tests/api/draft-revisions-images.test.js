// @vitest-environment node
// #666 (E273 task H81): a file that a kept revision of the same user still uses is never deleted by remove_image,
// remove_post, DELETE /api/images if_unused, or publish or delete of another draft. Real route() and SQL (PGlite);
// the blob store is faked. Fake data only.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://store.public.blob.vercel-storage.com/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {})
}))

import { deleteBlobUrls } from '../../server/blob.js'
import { route } from '../../server/router.js'
import { usedImageUrls } from '../../server/routes/drafts.js'
import { query } from '../../server/db.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

const HOST = 'https://store.public.blob.vercel-storage.com'
let db
let alice
let bob
let aliceCookie

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  vi.clearAllMocks()
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  bob = await db.insertUser({ github_id: 2, login: 'bob' })
  aliceCookie = await db.cookieFor(alice)
})

const blob = (uid, draftId, name) => `${HOST}/drafts/${uid}/${draftId}/${name}.png`
const post = (id, urls) => ({ id, text: id, images: urls.map((url) => ({ url })), embeddedTweet: null })
const call = (cookie, method, path, body) => route(apiRequest(path, { method, body, cookie }))
// A later edit by another actor: history merges same-actor edits made within 2 minutes, so the old state is kept only this way.
const setPosts = (draftId, posts) =>
  db.pg.query("update drafts set posts = $2::jsonb, last_actor_kind = 'user', last_actor_name = 'test' where id = $1", [draftId, JSON.stringify(posts)])
const deletedFiles = () => deleteBlobUrls.mock.calls.flatMap(([urls]) => urls)

describe('#666: remove_image keeps a file that the draft history still uses', () => {
  it('removing an image from the current post keeps it for remove_image and for DELETE /api/images if_unused', async () => {
    const one = blob(alice.id, 'x', 'one')
    const two = blob(alice.id, 'x', 'two')
    const draft = await db.insertDraft(alice.id, { posts: [post('a', [one, two])] })
    const removed = await call(aliceCookie, 'DELETE', `/api/drafts/${draft.id}/images`, { url: one })
    expect(removed.status).toBe(200)
    expect(await removed.json()).toMatchObject({ removed: 1, deleted: 0 })
    const ifUnused = await call(aliceCookie, 'DELETE', '/api/images', { url: one, if_unused: true })
    expect(await ifUnused.json()).toEqual({ ok: true, deleted: false })
    expect(deleteBlobUrls).not.toHaveBeenCalled()
  })
})

describe('#666: remove_post keeps a file that the draft history still uses', () => {
  it('removing the post keeps its image while the draft history still has it', async () => {
    const one = blob(alice.id, 'x', 'one')
    const draft = await db.insertDraft(alice.id, { posts: [post('a', [one]), post('b', [])] })
    const res = await call(aliceCookie, 'DELETE', `/api/drafts/${draft.id}/posts/a`)
    expect(res.status).toBe(200)
    expect(deleteBlobUrls).not.toHaveBeenCalled()
  })
})

describe('#666: publish and delete of another draft', () => {
  it('publishing draft B keeps a file that only draft A history uses; publishing A keeps it while B history still uses it', async () => {
    const shared = blob(alice.id, 'a', 'shared')
    const a = await db.insertDraft(alice.id, { title: 'A', posts: [post('a1', [shared])] })
    await setPosts(a.id, [post('a1', [])])
    const b = await db.insertDraft(alice.id, { title: 'B', posts: [post('b1', [shared])] })
    expect((await call(aliceCookie, 'POST', `/api/drafts/${b.id}/publish`)).status).toBe(200)
    expect(deleteBlobUrls).not.toHaveBeenCalled()
    expect((await call(aliceCookie, 'POST', `/api/drafts/${a.id}/publish`)).status).toBe(200)
    expect(deleteBlobUrls).not.toHaveBeenCalled()
  })

  it('publishing a draft still deletes a file that only its own posts use, when no other draft or history uses it', async () => {
    const own = blob(alice.id, 'a', 'own')
    const a = await db.insertDraft(alice.id, { title: 'A', posts: [post('a1', [own])] })
    expect((await call(aliceCookie, 'POST', `/api/drafts/${a.id}/publish`)).status).toBe(200)
    expect(deletedFiles()).toEqual([own])
  })

  it('deleting draft A keeps a file that draft B history uses', async () => {
    const shared = blob(alice.id, 'b', 'shared')
    const b = await db.insertDraft(alice.id, { title: 'B', posts: [post('b1', [shared])] })
    await setPosts(b.id, [post('b1', [])])
    const a = await db.insertDraft(alice.id, { title: 'A', posts: [post('a1', [shared])] })
    expect((await call(aliceCookie, 'DELETE', `/api/drafts/${a.id}`)).status).toBe(200)
    expect(deletedFiles()).toEqual([])
  })

  it('deleting a draft still deletes its own file that only its own posts and history use', async () => {
    const own = blob(alice.id, 'a', 'own')
    const a = await db.insertDraft(alice.id, { title: 'A', posts: [post('a1', [own])] })
    await setPosts(a.id, [post('a1', [own])])
    expect((await call(aliceCookie, 'DELETE', `/api/drafts/${a.id}`)).status).toBe(200)
    expect(deletedFiles()).toEqual([own])
  })
})

describe('#666: the owner only', () => {
  it('another user revision with the same URL does not keep the file', async () => {
    const url = blob(alice.id, 'x', 'same')
    const bobDraft = await db.insertDraft(bob.id, { title: 'Bob', posts: [post('p', [url])] })
    await setPosts(bobDraft.id, [post('p', [])])
    const aliceDraft = await db.insertDraft(alice.id, { title: 'Alice', posts: [post('a', [url])] })
    expect((await call(aliceCookie, 'DELETE', `/api/drafts/${aliceDraft.id}`)).status).toBe(200)
    expect(deletedFiles()).toEqual([url])
  })
})

describe('#666: JSON-escaped URLs match inside a version body', () => {
  it('tab, quote and backslash URLs in an old version are kept by if_unused', async () => {
    const base = `${HOST}/drafts/${alice.id}/esc/`
    const list = [`${base}tab\there.png`, `${base}quo"te.png`, `${base}back\\slash.png`]
    const draft = await db.insertDraft(alice.id, { title: 'Escaped', posts: [post('p1', list)] })
    await setPosts(draft.id, [post('p1', [])])
    expect([...(await usedImageUrls(query, alice.id, list, null))].sort()).toEqual([...list].sort())
    for (const url of list) {
      expect(await (await call(aliceCookie, 'DELETE', '/api/images', { url, if_unused: true })).json()).toEqual({ ok: true, deleted: false })
    }
    expect(deleteBlobUrls).not.toHaveBeenCalled()
  })
})
