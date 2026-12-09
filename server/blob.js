import { setBlobKeyFunction, isBlobUrl, isPrivateBlobUrl } from './draft-images.js'
import { forgetImages } from './image-ledger.js'

// The Vercel Blob implementation by default. The local dev server swaps in a filesystem one.
// The SDK is loaded on first use, so routes that never touch images do not pay for it at cold start.
// Two stores (#387): new uploads go to the private store, whose token is read from this one variable (name confirmed by the owner:
// Vercel builds `<prefix>_READ_WRITE_TOKEN` for a store connected with the prefix BLOB_PRIVATE). Old public images stay in the public store and keep the default BLOB_READ_WRITE_TOKEN.
const PRIVATE_TOKEN_ENV = 'BLOB_PRIVATE_READ_WRITE_TOKEN'

/** The private store's token. Throws an error that names the variable only, never its value. */
function privateToken() {
  const token = process.env[PRIVATE_TOKEN_ENV]
  if (typeof token !== 'string' || token === '') throw new Error(`${PRIVATE_TOKEN_ENV} is not set`)
  return token
}

// Each call names the store it works on: private by the URL's host, or by the options for put and list.
const tokenFor = (url) => (isPrivateBlobUrl(url) ? { token: privateToken() } : {})

let impl = {
  hasPrivate: true,
  put: async (pathname, body, options) => {
    const extra = options.access === 'private' ? { token: privateToken() } : {}
    return (await import('@vercel/blob')).put(pathname, body, { ...options, ...extra })
  },
  // Private and public URLs may be mixed in one call: one SDK call per store.
  del: async (urls) => {
    const sdk = await import('@vercel/blob')
    const priv = urls.filter(isPrivateBlobUrl)
    const pub = urls.filter((url) => !isPrivateBlobUrl(url))
    if (pub.length > 0) await sdk.del(pub)
    if (priv.length > 0) await sdk.del(priv, tokenFor(priv[0]))
  },
  // Maps the SDK's { blobs, hasMore } to { files, truncated } (admin plan A7). Lists the public store; `private: true` the private one.
  list: async ({ prefix, limit, private: isPrivate }) => {
    const found = await (await import('@vercel/blob')).list({ prefix, limit, ...(isPrivate ? { token: privateToken() } : {}) })
    return { files: found.blobs.map((blob) => ({ url: blob.url, size: blob.size })), truncated: found.hasMore }
  },
  // A private file's metadata as { contentType, size }, or null when it is not there. Reads no body (#786).
  head: async (pathname) => {
    const sdk = await import('@vercel/blob')
    try {
      const meta = await sdk.head(pathname, { token: privateToken() })
      return { contentType: meta.contentType, size: meta.size }
    } catch (error) {
      if (error instanceof sdk.BlobNotFoundError) return null
      throw error
    }
  },
  // A private file as { stream, contentType, size }, or null when it is not there.
  get: async (pathname) => {
    const result = await (await import('@vercel/blob')).get(pathname, { access: 'private', token: privateToken() })
    if (!result || result.statusCode !== 200) return null
    return { stream: result.stream, contentType: result.blob.contentType, size: result.blob.size }
  }
}

// A user's draft folder, `drafts/<user id>/` (the only prefix the admin reads list; plan A7).
const USER_FOLDER = /^drafts\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/
const LIST_LIMIT = 1000

/** Replaces the storage backend. `key(url)` maps a URL to its storage key, or null. */
export function setBlobImpl(next) {
  impl = next
  setBlobKeyFunction(next.key ?? null)
}

/** Uploads an image to the private store. The random suffix keeps every object URL unique. */
export function putBlob(pathname, body, { contentType }) {
  return impl.put(pathname, body, { access: 'private', contentType, addRandomSuffix: true })
}

/** True when the private file exists. Uses the store's metadata call (`head`), so the file body is never downloaded (#786). */
export async function privateBlobExists(key) {
  if (typeof impl.head !== 'function') return false
  return (await impl.head(key)) !== null
}

/** Reads one private file by its key (`drafts/<uid>/<draft>/<file>`): `{ stream, contentType, size }` or null. */
export async function getPrivateBlob(key) {
  if (typeof impl.get !== 'function') return null
  return impl.get(key)
}

/**
 * Deletes Blob objects by URL. Ignores URLs that are not managed Blob URLs and never throws:
 * a failed delete must not block the database change that follows it. Answers false when a file could not be
 * removed (the store or the image ledger failed), so a route can tell the person; true otherwise.
 */
export async function deleteBlobUrls(urls) {
  const blobUrls = urls.filter(isBlobUrl)
  if (blobUrls.length === 0) return true
  try {
    await impl.del(blobUrls)
    return await forgetImages(blobUrls)
  } catch (error) {
    console.error('[blob] delete failed', error)
    return false
  }
}

/**
 * Lists the objects under one user's draft folder, at most 1000 (admin plan A7). Throws unless `prefix` is
 * exactly `drafts/<uuid>/`, so no other folder can be listed through it.
 */
export function listBlobPrefix(prefix) {
  if (typeof prefix !== 'string' || !USER_FOLDER.test(prefix)) throw new Error('listBlobPrefix: not a user folder')
  return listBothStores(prefix)
}

// Old public files and new private files of the folder, in one answer; truncated when either store (or the sum) has more than the limit.
async function listBothStores(prefix) {
  const pub = await impl.list({ prefix, limit: LIST_LIMIT })
  if (!impl.hasPrivate) return pub
  const priv = await impl.list({ prefix, limit: LIST_LIMIT, private: true })
  const all = [...pub.files, ...priv.files]
  return { files: all.slice(0, LIST_LIMIT), truncated: pub.truncated || priv.truncated || all.length > LIST_LIMIT }
}

/**
 * Deletes every object under one user's draft folder (admin plan A9). The prefix is checked like
 * listBlobPrefix does. Lists up to 1000 files and deletes them, at most 20 times, until a listing is empty.
 * Errors of the backend are not swallowed: the caller must know. `remaining` is 0 only after an empty listing.
 * A thrown error carries `progress` ({ deleted, bytes }) for the audit row.
 */
export async function removeBlobPrefix(prefix) {
  if (typeof prefix !== 'string' || !USER_FOLDER.test(prefix)) throw new Error('removeBlobPrefix: not a user folder')
  let deleted = 0
  let bytes = 0
  let remaining = 0
  try {
    // The public store (old images) first, then the private store (new ones). A backend without `hasPrivate`
    // (the dev server, a test fake) has one store. The real backend throws when the private token is missing.
    for (const stores of [{}, { private: true }]) {
      if (stores.private && !impl.hasPrivate) continue
      const done = await removeFolder(prefix, stores)
      deleted += done.deleted
      bytes += done.bytes
      remaining += done.remaining
    }
    return { deleted, bytes, remaining }
  } catch (error) {
    const inner = error.progress ?? { deleted: 0, bytes: 0 }
    error.progress = { deleted: deleted + inner.deleted, bytes: bytes + inner.bytes }
    throw error
  }
}

async function removeFolder(prefix, stores) {
  let deleted = 0
  let bytes = 0
  const list = () => impl.list({ prefix, limit: LIST_LIMIT, ...stores })
  try {
    for (let round = 0; round < 20; round += 1) {
      const { files } = await list()
      if (files.length === 0) return { deleted, bytes, remaining: 0 }
      // Defence in depth: only URLs of this folder are ever passed to the backend's delete.
      if (!files.every((file) => typeof file.url === 'string' && file.url.includes(`/${prefix}`))) throw new Error('removeBlobPrefix: listing outside the folder')
      await impl.del(files.map((file) => file.url))
      deleted += files.length
      bytes += files.reduce((sum, file) => sum + Number(file.size ?? 0), 0)
    }
    return { deleted, bytes, remaining: (await list()).files.length }
  } catch (error) {
    error.progress = { deleted, bytes }
    throw error
  }
}
