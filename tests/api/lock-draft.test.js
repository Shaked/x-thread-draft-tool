// @vitest-environment node
// #400 (E273 task H19): lock or unlock an existing draft, history included. The test plays the browser with the browser's own
// code (src/utils/lockDraft.js); fetch goes to the router with the owner's cookie. Image files live in a fake Blob store.
// Each test names the step it guards: removing a step of the swap (a table, the last check, the file delete) fails one.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The editor's offline copy (IndexedDB): the helper forgets it after a lock.
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
// An image from a link (an AI app's add_image_from_url): fetched by a fake.
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { del as idbDel } from 'idb-keyval'
import { fetchRemoteImage } from '../../server/remote-image.js'
import { setBlobImpl } from '../../server/blob.js'
import { setQueryImpl } from '../../server/db.js'
import { route } from '../../server/router.js'
import { createApiToken } from '../../server/tokens.js'
import { openBytes, openJson, postImageInfo, postInfo, titleInfo } from '../../src/utils/sealedBox.js'
import { fileIdOf } from '../../src/utils/lockedImages.js'
import { sealRows, swapDraft } from '../../src/utils/lockDraft.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'
import { makePng, pngChunk } from './helpers/images.js'

const PRIV = 'https://store1.private.blob.vercel-storage.com/'
const store = new Map()
const deleted = []
const MARK = 'LOCKSWAP-qhvnrtkm'
const MARK_HE = 'החלפה-qhvnrtkm'
let db
let carol
let carolCookie
let carolToken
let key
let listOverride = null // a test replaces the Blob listing
let lockAnswer = null // the body of the last lock or unlock answer

beforeAll(async () => {
  db = await setupTestDb()
  setBlobImpl({
    hasPrivate: true,
    put: async (pathname, body, options) => {
      store.set(pathname, { body: new Uint8Array(body), contentType: options.contentType })
      return { url: `${PRIV}${pathname}` }
    },
    del: async (urls) => {
      for (const url of urls) {
        deleted.push(url)
        store.delete(url.slice(PRIV.length))
      }
    },
    list: async ({ prefix }) => listOverride?.() ?? { files: [...store.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ url: PRIV + k, size: 3 })), truncated: false },
    get: async (pathname) => {
      const found = store.get(pathname)
      return found ? { stream: new Blob([found.body]).stream(), contentType: found.contentType, size: found.body.byteLength } : null
    },
    key: (url) => (url.startsWith(PRIV) ? url.slice(PRIV.length) : null)
  })
  // The browser's fetch: same origin, with the owner's cookie.
  vi.stubGlobal('fetch', async (url, init = {}) => {
    const res = await route(new Request(`${APP_URL}${url}`, { ...init, headers: { ...init.headers, cookie: carolCookie } }))
    if (/\/drafts\/[^/]+\/(un)?lock$/.test(String(url))) lockAnswer = await res.clone().json().catch(() => null)
    return res
  })
})

beforeEach(async () => {
  await db.reset()
  store.clear()
  deleted.length = 0
  listOverride = null
  lockAnswer = null
  idbDel.mockClear()
  carol = await db.insertUser({ github_id: 3, login: 'carol' })
  carolCookie = await db.cookieFor(carol)
  carolToken = (await createApiToken(carol.id, { name: 't', expiresInDays: 1, via: 'web' })).token
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  key = { publicJwk: { kty: 'EC', crv: 'P-256', x, y }, privateKey: pair.privateKey }
  await db.pg.query(
    "insert into user_keys (user_id, public_key, wrapped_private, wrapped_private_recovery, salt, iterations) values ($1, $2::jsonb, $3, $3, $4, 600000)",
    [carol.id, JSON.stringify(key.publicJwk), 'W'.repeat(60), 'S'.repeat(22)]
  )
})

const call = (path, { method = 'GET', body, cookie = carolCookie, headers = {} } = {}) => route(apiRequest(`/api${path}`, { method, body, cookie, headers }))
const ageRevisions = (id) => db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [id])
// The marker rides in an image chunk the server keeps (metadata chunks are removed on upload).
const PNG = makePng([pngChunk('IDAT', [...Buffer.from(MARK)])])

/** Every row of every table, as text: the marker must be in none of them after a lock. */
async function allTables() {
  const { rows: tables } = await db.pg.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
  const parts = []
  for (const { table_name: name } of tables) parts.push(JSON.stringify((await db.pg.query(`select * from "${name}"`)).rows))
  return parts.join('\n')
}
const draftState = async (id) => ({
  draft: (await db.pg.query('select title, posts, version, locked from drafts where id = $1', [id])).rows[0],
  revisions: (await db.pg.query('select seq, version, label, title, post_order from draft_revisions where draft_id = $1 order by seq', [id])).rows,
  versions: (await db.pg.query('select post_id, seq, body from draft_post_versions where draft_id = $1 order by seq, post_id', [id])).rows
})

/** A plain draft with three revisions (title, post edits, an image) and the marker in every text. */
async function plainDraftWithHistory() {
  const res = await call('/drafts', { method: 'POST', body: { title: `${MARK} title`, posts: [{ id: 'a', text: `${MARK} one` }, { id: 'b', text: `${MARK_HE} two`, embeddedTweet: 'https://x.com/someone/status/400' }] } })
  const id = (await res.json()).draft.id
  const up = await call(`/images?draftId=${id}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: PNG })
  const { url } = await up.json()
  await ageRevisions(id)
  await call(`/drafts/${id}`, { method: 'PATCH', body: { posts: [{ id: 'a', text: `${MARK} one, edited`, images: [{ url }] }, { id: 'b', text: `${MARK_HE} two`, embeddedTweet: 'https://x.com/someone/status/400' }] } })
  await ageRevisions(id)
  await call(`/drafts/${id}`, { method: 'PATCH', body: { title: `${MARK_HE} new title`, posts: [{ id: 'b', text: `${MARK_HE} two` }, { id: 'a', text: `${MARK} one, edited`, images: [{ url }] }] } })
  return { id, url }
}

/** The readable view of a history: each revision's state as the browser opens it, without image addresses (they change). */
async function history(id) {
  const { revisions } = await (await call(`/drafts/${id}/revisions`)).json()
  const states = []
  for (const rev of revisions) {
    const { state } = await (await call(`/drafts/${id}/revisions/${rev.seq}`)).json()
    states.push({ seq: rev.seq, label: rev.label, actor: rev.actor_kind, title: state.title, posts: state.posts.map(({ images, ...post }) => ({ ...post, images: (images ?? []).length })) })
  }
  return states
}

/** The same history of a locked draft, opened with the key. */
async function openedHistory(id) {
  const { revisions } = await (await call(`/drafts/${id}/revisions`)).json()
  const states = []
  for (const rev of revisions) {
    const { state } = await (await call(`/drafts/${id}/revisions/${rev.seq}`)).json()
    const posts = await Promise.all(state.posts.map(async (post) => ({ id: post.id, ...(await openJson(key.privateKey, postInfo(id, post.id), post.sealed)), images: post.images.length })))
    const title = state.title ? await openJson(key.privateKey, titleInfo(id), state.title) : ''
    states.push({ seq: rev.seq, label: rev.label, actor: rev.actor_kind, title, posts })
  }
  return states
}

const plainOf = (states) => states.map((s) => ({ ...s, posts: s.posts.map((p) => ({ id: p.id, text: p.text, embeddedTweet: p.embeddedTweet ?? null, images: p.images })) }))

/** The lock upload as the browser builds it, files uploaded through the route. */
async function lockUpload(id) {
  const rows = await (await call(`/drafts/${id}/rows`)).json()
  const io = {
    fetchFile: async (url) => new Uint8Array(await (await call(`/images/${url.slice(PRIV.length + 'drafts/'.length)}`)).arrayBuffer()),
    upload: async (fileId, bytes) => (await (await call(`/images?draftId=${id}&for=lock&fileId=${fileId}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes })).json()).url
  }
  return { rows, body: await sealRows(rows, key.publicJwk, io) }
}

describe('lock an existing draft (#400)', () => {
  it('seals every title, post version and image file; the marker is in no table and no stored file; the plain file is deleted', async () => {
    const { id, url } = await plainDraftWithHistory()
    const before = await history(id)
    expect(before.length).toBe(3)
    expect(await allTables()).toContain(MARK) // a control
    const plainBytes = store.get(url.slice(PRIV.length)).body
    expect(Buffer.from(plainBytes).toString('latin1')).toContain(MARK) // a control: the stored file holds the marker

    const draft = await swapDraft(id, true, key)
    expect(draft.locked).toBe(true)
    const tables = await allTables()
    for (const marker of [MARK, MARK_HE]) expect(tables).not.toContain(marker)
    for (const [path, file] of store) expect(Buffer.from(file.body).toString('latin1'), path).not.toContain(MARK)
    expect(deleted).toEqual([url])
    expect(store.has(url.slice(PRIV.length))).toBe(false)
    expect(idbDel.mock.calls.map(([k]) => k).sort()).toEqual([`draft-${id}`, `draft-${id}-mine`]) // the offline plain copy

    // The same history, opened with the key; no revision was added by the lock.
    expect(plainOf(await openedHistory(id))).toEqual(plainOf(before))
    // The new file opens for its post and holds the picture.
    const sealedUrl = draft.posts.find((post) => post.id === 'a').images[0].url
    const bytes = store.get(sealedUrl.slice(PRIV.length)).body
    expect(Buffer.from(await openBytes(key.privateKey, postImageInfo(id, 'a', fileIdOf(sealedUrl)), bytes))).toEqual(Buffer.from(plainBytes))
  })

  it('unlock gives back the exact texts and history, and plain image files; the sealed files are deleted', async () => {
    const { id } = await plainDraftWithHistory()
    const before = await history(id)
    const lockedDraft = await swapDraft(id, true, key)
    const sealedUrl = lockedDraft.posts.find((post) => post.id === 'a').images[0].url
    deleted.length = 0

    const draft = await swapDraft(id, false, key)
    expect(draft.locked).toBe(false)
    expect(draft.title).toBe(`${MARK_HE} new title`)
    expect(plainOf(await history(id))).toEqual(plainOf(before))
    expect(deleted).toEqual([sealedUrl])
    const plainUrl = draft.posts.find((post) => post.id === 'a').images[0].url
    expect(plainUrl.endsWith('.sealed')).toBe(false)
    expect(Buffer.from(store.get(plainUrl.slice(PRIV.length)).body).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const { rows } = await db.pg.query("select count(*)::int as n from draft_post_versions where draft_id = $1 and body ? 'sealed'", [id])
    expect(rows[0].n).toBe(0)
  })

  it('a draft with no history: locking it leaves no revision row (the trigger writes nothing in rewrite mode)', async () => {
    const id = crypto.randomUUID()
    await db.pg.exec(`begin; set local app.revision_mode = 'rewrite';
      insert into drafts (id, user_id, title, posts) values ('${id}', '${carol.id}', '${MARK} bare', '[{"id":"a","text":"${MARK} bare post","images":[]}]'); commit;`)
    expect((await draftState(id)).revisions).toEqual([])
    await swapDraft(id, true, key)
    const after = await draftState(id)
    expect(after.revisions).toEqual([])
    expect(after.versions).toEqual([])
    expect(await allTables()).not.toContain(MARK)
  })

  it('a stale version is 412 and nothing changes', async () => {
    const { id } = await plainDraftWithHistory()
    const { body } = await lockUpload(id)
    const was = await draftState(id)
    const res = await call(`/drafts/${id}/lock`, { method: 'POST', body, headers: { 'if-match': `"${was.draft.version - 1}"` } })
    expect(res.status).toBe(412)
    expect(await draftState(id)).toEqual(was)
    expect((await call(`/drafts/${id}/lock`, { method: 'POST', body })).status).toBe(428) // If-Match is required
  })

  it('a missing, extra or repeated revision row is 409 and nothing changes (files included)', async () => {
    const { id } = await plainDraftWithHistory()
    const { rows, body } = await lockUpload(id)
    const was = await draftState(id)
    const files = [...store.keys()]
    const tag = { 'if-match': `"${rows.draft.version}"` }
    const variants = [
      { ...body, versions: body.versions.slice(1) },
      { ...body, versions: [...body.versions, { ...body.versions[0], seq: 99 }] },
      { ...body, versions: [...body.versions.slice(1), body.versions[1]] },
      { ...body, titles: body.titles.slice(1) },
      { ...body, titles: [body.titles[0], body.titles[0]] },
      { ...body, posts: [...body.posts].reverse() }
    ]
    for (const [i, sent] of variants.entries()) {
      const res = await call(`/drafts/${id}/lock`, { method: 'POST', body: sent, headers: tag })
      expect(res.status, `variant ${i}`).toBe(409)
    }
    expect(await draftState(id)).toEqual(was)
    expect(deleted).toEqual([])
    expect([...store.keys()]).toEqual(files)
  })

  it('a copy that cannot be cleared refuses the lock (409) and nothing changes (the last check)', async () => {
    const { id } = await plainDraftWithHistory()
    const { rows, body } = await lockUpload(id)
    const was = await draftState(id)
    // A revision title that a write cannot replace stands for any copy the swap cannot clear.
    await db.pg.exec(`create or replace function keep_title() returns trigger language plpgsql as $$ begin new.title := old.title; return new; end $$;
      create trigger keep_title before update on draft_revisions for each row execute function keep_title();`)
    try {
      const res = await call(`/drafts/${id}/lock`, { method: 'POST', body, headers: { 'if-match': `"${rows.draft.version}"` } })
      expect(res.status).toBe(409)
      expect((await res.json()).error).toContain('could not be cleared')
    } finally {
      await db.pg.exec('drop trigger keep_title on draft_revisions; drop function keep_title();')
    }
    expect(await draftState(id)).toEqual(was)
    expect(deleted).toEqual([])
  })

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
    listOverride = async () => ({ files: filler, truncated: true })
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
    listOverride = async () => { throw new Error('listing down') }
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
