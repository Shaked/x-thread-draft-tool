// Shared setup of the lock-an-existing-draft API tests (#400, #733): tests/api/lock-draft.test.js, lock-draft-failures.test.js
// and lock-draft-cleanup.test.js. One file became three so each stays well below the per-file time budget (#746).
// The test file keeps the vi.mock calls (they are hoisted per file); this helper registers the hooks and holds the fakes.
import { beforeAll, beforeEach, vi } from 'vitest'
import { del as idbDel } from 'idb-keyval'
import { setBlobImpl } from '../../../server/blob.js'
import { route } from '../../../server/router.js'
import { createApiToken } from '../../../server/tokens.js'
import { openJson, postInfo, titleInfo } from '../../../src/utils/sealedBox.js'
import { sealRows } from '../../../src/utils/lockDraft.js'
import { APP_URL, apiRequest, setupTestDb } from './db.js'
import { makePng, pngChunk } from './images.js'

export const PRIV = 'https://store1.private.blob.vercel-storage.com/'
export const store = new Map()
export const deleted = []
export const MARK = 'LOCKSWAP-qhvnrtkm'
export const MARK_HE = 'החלפה-qhvnrtkm'
// Live bindings: the hooks below set them, the tests read them.
export let db
export let carol
export let carolCookie
export let carolToken
export let key
export let lockAnswer = null // the body of the last lock or unlock answer
let listOverride = null // a test replaces the Blob listing
export const setListOverride = (fn) => { listOverride = fn }

export const call = (path, { method = 'GET', body, cookie = carolCookie, headers = {} } = {}) => route(apiRequest(`/api${path}`, { method, body, cookie, headers }))
export const ageRevisions = (id) => db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [id])
// The marker rides in an image chunk the server keeps (metadata chunks are removed on upload).
export const PNG = makePng([pngChunk('IDAT', [...Buffer.from(MARK)])])

/** Registers the beforeAll/beforeEach of both lock-draft test files. Call it once at the top of the file. */
export function useLockDraftSetup() {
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
}

/** Every row of every table, as text: the marker must be in none of them after a lock. */
export async function allTables() {
  const { rows: tables } = await db.pg.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")
  const parts = []
  for (const { table_name: name } of tables) parts.push(JSON.stringify((await db.pg.query(`select * from "${name}"`)).rows))
  return parts.join('\n')
}
export const draftState = async (id) => ({
  draft: (await db.pg.query('select title, posts, version, locked from drafts where id = $1', [id])).rows[0],
  revisions: (await db.pg.query('select seq, version, label, title, post_order from draft_revisions where draft_id = $1 order by seq', [id])).rows,
  versions: (await db.pg.query('select post_id, seq, body from draft_post_versions where draft_id = $1 order by seq, post_id', [id])).rows
})

/** A plain draft with three revisions (title, post edits, an image) and the marker in every text. */
export async function plainDraftWithHistory() {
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
export async function history(id) {
  const { revisions } = await (await call(`/drafts/${id}/revisions`)).json()
  const states = []
  for (const rev of revisions) {
    const { state } = await (await call(`/drafts/${id}/revisions/${rev.seq}`)).json()
    states.push({ seq: rev.seq, label: rev.label, actor: rev.actor_kind, title: state.title, posts: state.posts.map(({ images, ...post }) => ({ ...post, images: (images ?? []).length })) })
  }
  return states
}

/** The same history of a locked draft, opened with the key. */
export async function openedHistory(id) {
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

export const plainOf = (states) => states.map((s) => ({ ...s, posts: s.posts.map((p) => ({ id: p.id, text: p.text, embeddedTweet: p.embeddedTweet ?? null, images: p.images })) }))

/** The lock upload as the browser builds it, files uploaded through the route. */
export async function lockUpload(id) {
  const rows = await (await call(`/drafts/${id}/rows`)).json()
  const io = {
    fetchFile: async (url) => new Uint8Array(await (await call(`/images/${url.slice(PRIV.length + 'drafts/'.length)}`)).arrayBuffer()),
    upload: async (fileId, bytes) => (await (await call(`/images?draftId=${id}&for=lock&fileId=${fileId}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes })).json()).url
  }
  return { rows, body: await sealRows(rows, key.publicJwk, io) }
}
