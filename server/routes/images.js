import { query } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { requireUser } from '../session.js'
import { deleteBlobUrls, getPrivateBlob, putBlob } from '../blob.js'
import { isOwnedBlobUrl } from '../draft-images.js'
import { usedImageUrls } from './drafts.js'
import { fetchRemoteImage } from '../remote-image.js'
import { prepareImage } from '../image-safety.js'
import { recordImage } from '../image-ledger.js'
import { rememberFresh } from '../fresh-uploads.js'
import { authenticate } from '../session.js'
import { verifyLink } from '../image-links.js'
import { isBrowser, LOCKED_IMAGE_ERROR } from '../locked-drafts.js'
import { publicKeyOf, sealFile } from '../sealed-writes.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_BYTES = 4 * 1024 * 1024 // Vercel's request body limit is 4.5 MB

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

/**
 * Checks the bytes (type from the first bytes, metadata removed), stores them and counts them for the user. For a locked
 * draft (#394 PR B) the checked bytes are sealed to the user's public key first (place `xt-image|<draft id>|<file id>`, the
 * file id starts the file name) and only the sealed file is stored; the browser opens it and finds the type in the bytes.
 */
export async function storeChecked(uid, draftId, raw, { locked = false } = {}) {
  const { bytes, contentType } = prepareImage(raw)
  const fileId = crypto.randomUUID()
  const pathname = `drafts/${uid}/${draftId}/${fileId}.${locked ? 'sealed' : EXTENSIONS[contentType]}`
  const blob = locked
    ? await putBlob(pathname, await sealFile(await publicKeyOf(uid), draftId, fileId, bytes), { contentType: 'application/octet-stream' })
    : await putBlob(pathname, bytes, { contentType })
  await recordImage(uid, blob.url, bytes.byteLength)
  if (!locked) rememberFresh(uid, blob.url) // a sealed file is for its locked draft only
  return blob.url
}

/**
 * #394: no plain image file for a locked draft; refused before any byte is read. #398: the browser sends a file it sealed
 * itself, with the file id the seal is bound to; any other caller, or a browser upload without a file id, stays a 409.
 * #400: the browser that locks or unlocks a draft first uploads its files in the new format (`for=lock`: sealed, with a file
 * id, to a draft that is not locked yet; `for=unlock`: plain, to a locked draft). They are used only if the swap commits.
 */
function uploadAllowed(session, locked, fileId, purpose) {
  if (purpose !== null && (purpose !== (locked ? 'unlock' : 'lock') || !isBrowser(session) || (purpose === 'unlock') === (fileId !== null))) {
    throw new HttpError(400, 'for=lock sends a sealed file with a fileId to a draft that is not locked; for=unlock a plain file to a locked one')
  }
  if (locked && !(isBrowser(session) && (fileId !== null || purpose === 'unlock'))) throw new HttpError(409, LOCKED_IMAGE_ERROR)
  if (fileId !== null && (!(locked || purpose === 'lock') || !UUID_RE.test(fileId))) throw new HttpError(400, 'fileId is only for a locked draft, as a UUID')
}

/** POST /api/images?draftId=<uuid>: raw image bytes, owner of the draft only. */
async function uploadImage({ request, url }) {
  const session = await requireUser(request)
  const draftId = url.searchParams.get('draftId')
  if (!draftId || !UUID_RE.test(draftId)) throw new HttpError(404, 'Draft not found')

  const { rows } = await query('select locked from drafts where id = $1 and user_id = $2', [draftId, session.uid])
  if (!rows[0]) throw new HttpError(404, 'Draft not found')
  const fileId = url.searchParams.get('fileId')
  uploadAllowed(session, rows[0].locked, fileId, url.searchParams.get('for'))

  if (Number(request.headers.get('content-length') || 0) > MAX_BYTES) {
    throw new HttpError(413, 'Image must be 4 MB or smaller')
  }

  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.byteLength > MAX_BYTES) throw new HttpError(413, 'Image must be 4 MB or smaller')
  if (bytes.byteLength === 0) throw new HttpError(400, 'Empty upload')

  if (fileId !== null) return json({ url: await storeSealed(session.uid, draftId, fileId.toLowerCase(), bytes) }, 201)
  return json({ url: await storeChecked(session.uid, draftId, bytes) }, 201)
}

// The smallest sealed file: the raw ephemeral key (65 bytes, starting 0x04), the nonce (12), one byte and the tag (16).
const SEALED_MIN = 65 + 12 + 1 + 16

/**
 * Stores a file the browser sealed for a locked draft (#398) as it came: the server cannot open it, so it checks the shape
 * only. No image type starts with 0x04, so a plain image sent by mistake is refused here and never stored.
 */
async function storeSealed(uid, draftId, fileId, bytes) {
  if (bytes.byteLength < SEALED_MIN || bytes[0] !== 0x04) throw new HttpError(400, 'This file is not sealed')
  const blob = await putBlob(`drafts/${uid}/${draftId}/${fileId}.sealed`, bytes, { contentType: 'application/octet-stream' })
  await recordImage(uid, blob.url, bytes.byteLength)
  return blob.url
}

/**
 * DELETE /api/images with `{ url }`: only objects under the caller's own prefix. With
 * `if_unused: true` the file is deleted only when no draft of the caller still uses it; the answer
 * then says whether it was deleted. Without it (or with false) the answer is `{ ok: true }`, as before.
 */
async function deleteImage({ request }) {
  const session = await requireUser(request)
  const body = await readJson(request, 10_000)
  const target = typeof body?.url === 'string' ? body.url : ''
  const ifUnused = body?.if_unused

  if (!/^https?:\/\//.test(target)) throw new HttpError(400, 'Invalid image URL')
  if (!isOwnedBlobUrl(target, session.uid)) {
    throw new HttpError(403, 'Not allowed to delete this image')
  }
  if (ifUnused !== undefined && typeof ifUnused !== 'boolean') throw new HttpError(400, 'if_unused must be true or false')

  if (ifUnused === true) {
    if ((await usedImageUrls(query, session.uid, [target], null)).has(target)) return json({ ok: true, deleted: false })
    await deleteBlobUrls([target])
    return json({ ok: true, deleted: true })
  }
  await deleteBlobUrls([target])
  return json({ ok: true })
}

/** POST /api/images/from-url { draftId, url }: the server fetches the image (owner only). */
async function uploadImageFromUrl({ request }) {
  const session = await requireUser(request)
  const body = await readJson(request, 10_000)
  const draftId = typeof body?.draftId === 'string' ? body.draftId : ''
  if (!UUID_RE.test(draftId)) throw new HttpError(404, 'Draft not found')
  const { rows } = await query('select id, locked from drafts where id = $1 and user_id = $2', [draftId, session.uid])
  if (!rows[0]) throw new HttpError(404, 'Draft not found')
  // #394 PR B: for a locked draft the fetched bytes are sealed before they are stored; no plain file is kept.
  return json(await storeRemoteImage(session.uid, rows[0].id, body.url, { locked: rows[0].locked }), 201)
}

/**
 * Fetches a public image and stores it under the caller's own prefix. Answers { url, sourceUrl }. For a locked draft the file
 * is sealed and the answer is { url }: the source URL is stored nowhere and not sent back (the browser seals it in the post).
 */
export async function storeRemoteImage(uid, draftId, sourceUrl, { locked = false } = {}) {
  if (locked) await publicKeyOf(uid) // no key: 409 before anything is fetched
  const { bytes } = await fetchRemoteImage(sourceUrl)
  const url = await storeChecked(uid, draftId, bytes, { locked })
  return locked ? { url } : { url, sourceUrl }
}

const NOT_FOUND = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'private, no-store' } })
const FILE_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/

/**
 * GET /api/images/<uid>/<draft>/<file> (#387): a private image. Served to its owner (a session or an OAuth/API caller whose
 * user id is the first part of the key), or to anyone holding a live signed link (`exp`, `sig`; 10 minutes, made for the share
 * page and the MCP thread view). Every other case is a 404, also an admin viewing as the owner and a missing sign-in, so the
 * route does not tell whether a file exists.
 */
async function getImage({ request, url, params }) {
  const { uid, draft, file } = params
  if (!UUID_RE.test(uid) || !UUID_RE.test(draft) || !FILE_RE.test(file)) return NOT_FOUND()
  const key = `drafts/${uid}/${draft}/${file}`
  const signed = url.searchParams.has('sig')
  if (signed ? !verifyLink(key, url.searchParams.get('exp'), url.searchParams.get('sig')) : !(await isOwner(request, uid))) return NOT_FOUND()
  const found = await getPrivateBlob(key)
  if (!found) return NOT_FOUND()
  return new Response(found.stream, {
    status: 200,
    headers: {
      'content-type': /^image\/(png|jpeg|webp|gif)$/.test(found.contentType) ? found.contentType : 'application/octet-stream',
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff',
      ...(found.size ? { 'content-length': String(found.size) } : {})
    }
  })
}

/** True when the request is the owner of the file: any sign-in works except viewing as someone (#289), which is refused. */
async function isOwner(request, uid) {
  try {
    const caller = await authenticate(request)
    return Boolean(caller) && !caller.viewAs && String(caller.uid) === uid
  } catch {
    return false
  }
}

export const imageRoutes = [
  { method: 'GET', path: '/images/:uid/:draft/:file', handler: getImage, ci: true },
  { method: 'POST', path: '/images', handler: uploadImage, ci: true },
  { method: 'POST', path: '/images/from-url', handler: uploadImageFromUrl, ci: true },
  { method: 'DELETE', path: '/images', handler: deleteImage, ci: true }
]
