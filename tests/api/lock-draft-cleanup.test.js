// @vitest-environment node
// #400 (E273 task H19): lock or unlock an existing draft, history included. The test plays the browser with the browser's own
// code (src/utils/lockDraft.js); fetch goes to the router with the owner's cookie. Image files live in a fake Blob store.
// Each test names the step it guards: removing a step of the swap (a table, the last check, the file delete) fails one.
// Part 3 of 3 (old files, the 1000-file folder, races with a duplicate and a restore). #746 split one file into three so each stays well under the time budget; the setup is in helpers/lock-draft.js.
import { describe, expect, it, vi } from 'vitest'

// The editor's offline copy (IndexedDB): the helper forgets it after a lock.
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
// An image from a link (an AI app's add_image_from_url): fetched by a fake.
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { fetchRemoteImage } from '../../server/remote-image.js'
import { setQueryImpl } from '../../server/db.js'
import { swapDraft } from '../../src/utils/lockDraft.js'
import { makePng } from './helpers/images.js'
import { PRIV, MARK, store, deleted, db, carol, carolToken, key, lockAnswer, setListOverride, call, PNG, draftState, plainDraftWithHistory, lockUpload, useLockDraftSetup } from './helpers/lock-draft.js'

useLockDraftSetup()

describe('lock an existing draft (#400)', () => {
  it('a file another tab uploads while the swap runs is not removed by the sweep (only files from before the swap)', async () => {
    const { id } = await plainDraftWithHistory()
    await swapDraft(id, true, key)
    const fresh = `drafts/${carol.id}/${id}/fresh-upload.png`
    setQueryImpl(async (text, params = []) => {
      if (/update drafts set title = \$3, posts = \$4::jsonb, locked/.test(text)) store.set(fresh, { body: PNG, contentType: 'image/png' })
      const result = await db.pg.query(text, params)
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    })
    try {
      await swapDraft(id, false, key)
    } finally {
      setQueryImpl(async (text, params = []) => {
        const result = await db.pg.query(text, params)
        return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
      })
    }
    expect(store.has(fresh)).toBe(true)
  })

  it('an AI app image fetched as sealed is not attached when the draft was unlocked meanwhile (409)', async () => {
    const { id } = await plainDraftWithHistory()
    await swapDraft(id, true, key)
    // The unlock commits while the app's image is fetched and sealed (here only the flag and the version change).
    fetchRemoteImage.mockImplementationOnce(async () => {
      await db.pg.query('update drafts set locked = false, version = version + 1 where id = $1', [id])
      return { bytes: makePng() }
    })
    const before = (await draftState(id)).draft.posts
    const res = await call(`/drafts/${id}/images`, { method: 'POST', cookie: null, headers: { authorization: `Bearer ${carolToken}` }, body: { url: 'https://example.com/a.png', post_id: 'a' } })
    expect(res.status).toBe(409)
    expect((await draftState(id)).draft.posts).toEqual(before)
  })

  it('a second lock of the same draft is 409 "already locked", also when both run at once', async () => {
    const { id } = await plainDraftWithHistory()
    const first = await lockUpload(id)
    const second = await lockUpload(id)
    const tag = { 'if-match': `"${first.rows.draft.version}"` }
    const answers = await Promise.all([first, second].map(({ body }) => call(`/drafts/${id}/lock`, { method: 'POST', body, headers: tag })))
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409])
    const again = await lockUpload(id).catch(() => null)
    const locked = await draftState(id)
    expect(locked.draft.locked).toBe(true)
    const res = await call(`/drafts/${id}/lock`, { method: 'POST', body: again?.body ?? second.body, headers: { 'if-match': `"${locked.draft.version}"` } })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('already locked')
  })

  it('no answer from the swap keeps every file, so a lock that still commits loses no image (only a 4xx is a refusal)', async () => {
    const { id, url } = await plainDraftWithHistory()
    const realFetch = globalThis.fetch
    let late
    vi.stubGlobal('fetch', async (path, init) => {
      if (String(path).endsWith('/lock')) {
        // The browser gives up first; the server runs the lock 100 ms later.
        late = new Promise((resolve) => setTimeout(resolve, 100)).then(() => realFetch(path, init))
        throw new TypeError('network error')
      }
      return realFetch(path, init)
    })
    try {
      await expect(swapDraft(id, true, key)).rejects.toThrow('could not tell whether this worked')
    } finally {
      vi.stubGlobal('fetch', realFetch)
    }
    expect((await late).status).toBe(200)
    const { draft } = await draftState(id)
    expect(draft.locked).toBe(true)
    const sealed = draft.posts.find((post) => post.id === 'a').images[0].url
    expect(store.has(sealed.slice(PRIV.length))).toBe(true) // the new copy
    expect(store.has(url.slice(PRIV.length))).toBe(false) // the old one, removed by the server after its commit
  })

  it('files of the old format that no row uses are removed from the draft folder: after a lock and after an unlock', async () => {
    const { id } = await plainDraftWithHistory()
    const orphan = (await (await call(`/images?draftId=${id}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: PNG })).json()).url
    expect(Buffer.from(store.get(orphan.slice(PRIV.length)).body).toString('latin1')).toContain(MARK) // a control
    await swapDraft(id, true, key)
    expect(store.has(orphan.slice(PRIV.length))).toBe(false)
    for (const [path, file] of store) expect(Buffer.from(file.body).toString('latin1'), path).not.toContain(MARK)
    // A plain file a refused or interrupted unlock left next to the locked draft goes at the next swap.
    const left = (await (await call(`/images?draftId=${id}&for=unlock`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: PNG })).json()).url
    const draft = await swapDraft(id, false, key)
    expect(store.has(left.slice(PRIV.length))).toBe(false)
    const plainUrl = draft.posts.find((post) => post.id === 'a').images[0].url
    expect(store.has(plainUrl.slice(PRIV.length))).toBe(true)
    expect([...store.keys()].some((k) => k.endsWith('.sealed'))).toBe(false)
  })

  // #733: the ledger (image_files) names the draft's files; the folder listing (1000 files at most) is only a second check.
  // A light draft (no history): the plain files sit in its folder, known to the ledger, used by no row.
  const plainFolderDraft = async (title) => (await (await call('/drafts', { method: 'POST', body: { title, posts: [{ id: 'a', text: title }] } })).json()).draft.id
  const plainUpload = async (id) => (await (await call(`/images?draftId=${id}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: PNG })).json()).url

  it('a folder over 1000 files: the draft\'s own plain copies are cleared from the ledger, the swap says some may remain, other drafts are untouched', async () => {
    const id = await plainFolderDraft('mine')
    const own = [await plainUpload(id), await plainUpload(id)]
    const other = await plainFolderDraft('other')
    const otherFile = await plainUpload(other)
    // The listing is full of other files and cut off: the draft's own files are not in it.
    const filler = Array.from({ length: 1000 }, (_, i) => ({ url: `${PRIV}drafts/${carol.id}/${other}/filler-${i}.png`, size: 3 }))
    setListOverride(async () => ({ files: filler, truncated: true }))
    const shown = await swapDraft(id, true, key)
    expect(shown.cleanup_incomplete).toBe(true) // the browser helper passes the flag on to the editor
    for (const url of own) expect(store.has(url.slice(PRIV.length))).toBe(false)
    expect(store.has(otherFile.slice(PRIV.length))).toBe(true)
    expect(deleted.every((one) => !one.includes(`/${other}/`))).toBe(true)
    expect(lockAnswer.cleanup_incomplete).toBe(true)
    expect(lockAnswer.notice).toMatch(/may remain/)
  })

  it('a failing listing: the ledger still clears the draft\'s copies and the lock succeeds with the same flag', async () => {
    const id = await plainFolderDraft('mine')
    const url = await plainUpload(id)
    setListOverride(async () => { throw new Error('listing down') })
    const draft = await swapDraft(id, true, key)
    expect(draft.locked).toBe(true)
    expect(store.has(url.slice(PRIV.length))).toBe(false)
    expect(lockAnswer.cleanup_incomplete).toBe(true)
  })

  it('a complete listing adds no notice, and a file in the folder that the ledger lacks is still cleared', async () => {
    const id = await plainFolderDraft('mine')
    const path = `drafts/${carol.id}/${id}/unledgered.png`
    store.set(path, { body: PNG, contentType: 'image/png' })
    await swapDraft(id, true, key)
    expect(store.has(path)).toBe(false)
    expect(lockAnswer.cleanup_incomplete).toBeUndefined()
  })

  it('a duplicate that read the draft before a lock inserts no plain copy after it (409)', async () => {
    const { id } = await plainDraftWithHistory()
    setQueryImpl(async (text, params = []) => {
      if (/insert into drafts \(user_id, title, posts, last_actor_kind/.test(text)) await db.pg.query('update drafts set locked = true where id = $1', [id])
      const result = await db.pg.query(text, params)
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    })
    let res
    try {
      res = await call(`/drafts/${id}/duplicate`, { method: 'POST' })
    } finally {
      setQueryImpl(async (text, params = []) => {
        const result = await db.pg.query(text, params)
        return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
      })
    }
    expect(res.status).toBe(409)
    expect((await db.pg.query('select count(*)::int as n from drafts where user_id = $1', [carol.id])).rows[0].n).toBe(1)
  })

  it('a restore that read a plain state before a lock does not write it into the now locked draft', async () => {
    const { id } = await plainDraftWithHistory()
    const was = await draftState(id)
    // The lock commits between the restore's read and its write (only the flag here: the write must check it).
    setQueryImpl(async (text, params = []) => {
      if (/last_actor_kind = 'restore'/.test(text)) await db.pg.query('update drafts set locked = true where id = $1', [id])
      const result = await db.pg.query(text, params)
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    })
    let res
    try {
      res = await call(`/drafts/${id}/revisions/1/restore`, { method: 'POST' })
    } finally {
      setQueryImpl(async (text, params = []) => {
        const result = await db.pg.query(text, params)
        return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
      })
    }
    expect(res.status).toBe(409)
    expect((await draftState(id)).draft.posts).toEqual(was.draft.posts)
  })
})
