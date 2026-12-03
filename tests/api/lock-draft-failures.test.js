// @vitest-environment node
// #400 (E273 task H19): lock or unlock an existing draft, history included. The test plays the browser with the browser's own
// code (src/utils/lockDraft.js); fetch goes to the router with the owner's cookie. Image files live in a fake Blob store.
// Each test names the step it guards: removing a step of the swap (a table, the last check, the file delete) fails one.
// Part 2 of 3 (failed and lost swaps, files other drafts keep, who may call). #746 split one file into three so each stays well under the time budget; the setup is in helpers/lock-draft.js.
import { describe, expect, it, vi } from 'vitest'

// The editor's offline copy (IndexedDB): the helper forgets it after a lock.
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
// An image from a link (an AI app's add_image_from_url): fetched by a fake.
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { swapDraft } from '../../src/utils/lockDraft.js'
import { PRIV, MARK, store, deleted, db, carol, carolToken, key, call, PNG, draftState, plainDraftWithHistory, lockUpload, useLockDraftSetup } from './helpers/lock-draft.js'

useLockDraftSetup()

describe('lock an existing draft (#400)', () => {
  it('a plain value or a plain image left in the upload is refused: the server checks the format, not the browser', async () => {
    const { id, url } = await plainDraftWithHistory()
    const { rows, body } = await lockUpload(id)
    const tag = { 'if-match': `"${rows.draft.version}"` }
    const plainBody = { ...body, versions: body.versions.map((row, i) => (i === 0 ? { ...row, body: { id: row.body.id, text: MARK } } : row)) }
    expect((await call(`/drafts/${id}/lock`, { method: 'POST', body: plainBody, headers: tag })).status).toBe(400)
    const plainImage = { ...body, posts: body.posts.map((post) => (post.id === 'a' ? { ...post, images: [{ url }] } : post)) }
    expect((await call(`/drafts/${id}/lock`, { method: 'POST', body: plainImage, headers: tag })).status).toBe(409)
    expect((await draftState(id)).draft.locked).toBe(false)
  })

  it('a file another draft still uses is kept (a duplicate shares files)', async () => {
    const { id, url } = await plainDraftWithHistory()
    expect((await call(`/drafts/${id}/duplicate`, { method: 'POST' })).status).toBe(201)
    await swapDraft(id, true, key)
    expect(deleted).toEqual([])
    expect(store.has(url.slice(PRIV.length))).toBe(true)
  })

  it('a refused swap deletes the files the browser uploaded for it', async () => {
    const { id } = await plainDraftWithHistory()
    const kept = [...store.keys()]
    // The browser reads the rows and uploads its sealed files; a write lands before the lock call, so the lock is 412.
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (path, init) => {
      if (String(path).endsWith('/lock')) await db.pg.query('update drafts set version = version + 1 where id = $1', [id])
      return realFetch(path, init)
    })
    try {
      await expect(swapDraft(id, true, key)).rejects.toMatchObject({ status: 412 })
    } finally {
      vi.stubGlobal('fetch', realFetch)
    }
    expect([...store.keys()].sort()).toEqual(kept.sort())
    expect(deleted.length).toBe(1) // the one sealed file it had uploaded
    expect((await draftState(id)).draft.locked).toBe(false)
  })

  it('a lost answer after the swap committed keeps the new files (only files no draft uses are deleted)', async () => {
    const { id } = await plainDraftWithHistory()
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (path, init) => {
      const res = await realFetch(path, init)
      if (String(path).endsWith('/lock')) throw new TypeError('network error') // committed, but the answer never arrives
      return res
    })
    try {
      await expect(swapDraft(id, true, key)).rejects.toThrow('could not tell whether this worked')
    } finally {
      vi.stubGlobal('fetch', realFetch)
    }
    const { draft } = await draftState(id)
    expect(draft.locked).toBe(true)
    const sealed = draft.posts.find((post) => post.id === 'a').images[0].url
    expect(store.has(sealed.slice(PRIV.length))).toBe(true)
  })

  it('a failed image waits for the other image tasks, so no file uploaded later is left behind', async () => {
    const { id } = await plainDraftWithHistory()
    const res = await call(`/drafts/${id}`)
    const posts = (await res.json()).draft.posts
    const up = await call(`/images?draftId=${id}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: PNG })
    const second = (await up.json()).url
    await call(`/drafts/${id}`, { method: 'PATCH', body: { posts: posts.map((post) => (post.id === 'b' ? { ...post, images: [{ url: second }] } : post)) } })
    const kept = [...store.keys()].sort()
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (path, init) => {
      if (String(path).includes('/api/images/') && String(path).endsWith(second.split('/').pop())) {
        await new Promise((resolve) => setTimeout(resolve, 50)) // still running when the other one fails
        return realFetch(path, init)
      }
      if (String(path).startsWith('/api/images/')) return new Response('', { status: 500 })
      return realFetch(path, init)
    })
    try {
      await expect(swapDraft(id, true, key)).rejects.toThrow('could not be read')
      await new Promise((resolve) => setTimeout(resolve, 200)) // time for a late upload to land
    } finally {
      vi.stubGlobal('fetch', realFetch)
    }
    expect([...store.keys()].sort()).toEqual(kept)
  })

  it('only the browser: an API token is 403 on rows, lock and unlock; another user is 404', async () => {
    const { id } = await plainDraftWithHistory()
    const { body } = await lockUpload(id)
    const token = { authorization: `Bearer ${carolToken}` }
    expect((await call(`/drafts/${id}/rows`, { cookie: null, headers: token })).status).toBe(403)
    for (const action of ['lock', 'unlock']) {
      expect((await call(`/drafts/${id}/${action}`, { method: 'POST', cookie: null, body, headers: { ...token, 'if-match': '"1"' } })).status, action).toBe(403)
    }
    const dave = await db.insertUser({ github_id: 4, login: 'dave' })
    expect((await call(`/drafts/${id}/rows`, { cookie: await db.cookieFor(dave) })).status).toBe(404)
    // The upload paths for the swap are browser only too.
    expect((await call(`/images?draftId=${id}&for=lock&fileId=${crypto.randomUUID()}`, { method: 'POST', cookie: null, headers: { ...token, 'content-type': 'image/png' }, body: PNG })).status).toBe(400)
  })

  it('locking a locked draft, or unlocking a normal one, is 409; no key record is 409', async () => {
    const { id } = await plainDraftWithHistory()
    const { rows, body } = await lockUpload(id)
    expect((await call(`/drafts/${id}/unlock`, { method: 'POST', body: { title: '', posts: [], titles: [], versions: [] }, headers: { 'if-match': `"${rows.draft.version}"` } })).status).toBe(409)
    await db.pg.query('delete from user_keys where user_id = $1', [carol.id])
    expect((await call(`/drafts/${id}/lock`, { method: 'POST', body, headers: { 'if-match': `"${rows.draft.version}"` } })).status).toBe(409)
  })
})
