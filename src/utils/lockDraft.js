// Lock or unlock an existing draft, history included (#400, plan docs/plans/revisions-and-encryption.md 3.7). The browser
// reads every row (GET /drafts/:id/rows), seals or opens every title, post version and image file, and sends the whole set
// in one call with If-Match. Image files are uploaded first in the new format; the server deletes the old ones only after
// its swap commits, and the new ones are deleted again here when the swap is refused. Nothing is written to storage.
import { del } from 'idb-keyval'
import { openJson, postImageInfo, postInfo, sealBytes, sealJson, titleInfo } from './sealedBox.js'
import { openImage } from './lockedImages.js'
import { displayImageUrl } from './image-src.js'
import { xLength } from './xLength.js'

const textOf = (value) => (typeof value === 'string' ? value : '')
const embedOf = (value) => (typeof value === 'string' && value.trim() !== '' ? value : null)
const urlOf = (img) => (typeof img === 'string' ? img : img?.url)

/** `rows` (GET /drafts/:id/rows) in the other format; `file(postId, url)` gives an image's new address, null when gone. */
async function swapRows(rows, { swapTitle, swapPost, file }, track) {
  const files = new Map()
  const moved = (postId, url) => {
    const key = `${postId}|${url}`
    if (!files.has(key)) {
      files.set(key, file(postId, url))
      track?.push(files.get(key))
    }
    return files.get(key)
  }
  const post = async (one) => {
    const urls = await Promise.all((Array.isArray(one.images) ? one.images : []).map((img) => moved(one.id, urlOf(img))))
    return { ...(await swapPost(one)), images: urls.filter(Boolean).map((url) => ({ url })) }
  }
  return {
    title: await swapTitle(rows.draft.title),
    posts: await Promise.all(rows.draft.posts.map(post)),
    titles: await Promise.all(rows.titles.map(async (row) => ({ seq: row.seq, title: await swapTitle(row.title) }))),
    versions: await Promise.all(rows.versions.map(async (row) => ({ key: row.key, seq: row.seq, body: row.body === null ? null : await post(row.body) })))
  }
}

/** The lock upload: every title and post version sealed to `publicJwk`, every image file sealed and uploaded by `io.upload`. */
export function sealRows(rows, publicJwk, io) {
  const id = rows.draft.id
  return swapRows(rows, {
    swapTitle: async (title) => (textOf(title) === '' ? null : sealJson(publicJwk, titleInfo(id), title)),
    swapPost: async (post) => ({
      id: post.id,
      sealed: await sealJson(publicJwk, postInfo(id, post.id), { text: textOf(post.text), embeddedTweet: embedOf(post.embeddedTweet) }),
      xlen: xLength(textOf(post.text))
    }),
    file: async (postId, url) => {
      const bytes = await io.fetchFile(url)
      if (!bytes) return null
      const fileId = crypto.randomUUID()
      return io.upload(fileId, await sealBytes(publicJwk, postImageInfo(id, postId, fileId), bytes))
    }
  }, io.track)
}

/** The unlock upload: every sealed value opened with `privateKey`, every image file opened and uploaded plain by `io.upload`. */
function openRows(rows, privateKey, io) {
  const id = rows.draft.id
  return swapRows(rows, {
    swapTitle: async (title) => (title ? textOf(await openJson(privateKey, titleInfo(id), title)) : ''),
    swapPost: async (post) => {
      const value = await openJson(privateKey, postInfo(id, post.id), post.sealed)
      return { id: post.id, text: textOf(value?.text), embeddedTweet: embedOf(value?.embeddedTweet) }
    },
    file: async (postId, url) => {
      const bytes = await io.fetchFile(url)
      return bytes ? io.upload(null, await openImage(privateKey, id, postId, url, bytes)) : null
    }
  }, io.track)
}

/** The bytes of one stored image through the app, or null when the file is gone (404). Any other failure stops the swap. */
async function fetchFile(url) {
  const res = await fetch(displayImageUrl(url), { credentials: 'same-origin' })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`An image could not be read (HTTP ${res.status}). Nothing was changed.`)
  return new Uint8Array(await res.arrayBuffer())
}

async function call(path, { method = 'GET', body, headers = {} } = {}) {
  const raw = body instanceof Blob || body instanceof Uint8Array
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': raw ? body.type || 'application/octet-stream' : 'application/json' }) },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body)
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, draft: data.draft })
  return data
}

/** Locks (with `key.publicJwk`) or unlocks (with `key.privateKey`) the draft `id`; resolves to the saved draft. */
export async function swapDraft(id, lock, key) {
  const path = `/drafts/${encodeURIComponent(id)}`
  const rows = await call(`${path}/rows`)
  const sent = []
  const upload = (fileId, bytes) => {
    const query = `draftId=${encodeURIComponent(id)}&for=${lock ? 'lock' : 'unlock'}${fileId ? `&fileId=${fileId}` : ''}`
    const done = call(`/images?${query}`, { method: 'POST', body: bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'application/octet-stream' }) }).then((data) => data.url)
    sent.push(done)
    return done
  }
  const io = { fetchFile, upload, track: [] }
  let asked = false // the swap request went out: from then on only a 4xx answer is a certain refusal
  try {
    const body = lock ? await sealRows(rows, key.publicJwk, io) : await openRows(rows, key.privateKey, io)
    asked = true
    const draft = (await call(`${path}/${lock ? 'lock' : 'unlock'}`, { method: 'POST', body, headers: { 'if-match': `"${rows.draft.version}"` } })).draft
    if (lock) await forgetCachedCopy(id)
    return draft
  } catch (err) {
    // No answer, or a server error: the swap may still commit with these files, so none is deleted (an unused file is
    // better than losing both copies; the server removes unused files of the draft at its next swap).
    if (asked && !(err.status >= 400 && err.status < 500)) {
      throw Object.assign(new Error('We could not tell whether this worked. Reload the page and check the draft.'), { status: err.status, cause: err })
    }
    // A certain refusal: every file task first ends (a later one could still upload), then the files no draft uses go.
    await Promise.allSettled(io.track)
    const urls = (await Promise.allSettled(sent)).filter((one) => one.status === 'fulfilled').map((one) => one.value)
    await Promise.all(urls.map((url) => call('/images', { method: 'DELETE', body: { url, if_unused: true } }).catch(() => {})))
    throw err
  }
}

/** The editor's offline copy (IndexedDB) is plain text: gone once the draft is locked. No IndexedDB: nothing to forget. */
const forgetCachedCopy = (id) => Promise.all([del(`draft-${id}`), del(`draft-${id}-mine`)]).catch(() => {})
