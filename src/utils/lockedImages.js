// Private drafts, step 4 part 2 (#398, plan docs/plans/revisions-and-encryption.md section 3.5): the image files of a
// locked draft. The browser seals a file before upload (`sealBytes`: a fresh key for each file, AES-256-GCM), bound to
// its draft, its post and its file id, so only ciphertext reaches the server. To show a file the browser fetches the
// sealed bytes, opens them and draws the picture on a canvas. Opened files live in this tab's memory only, never in storage.
import { useEffect, useState } from 'react'
import { imagesApi } from './api.js'
import { displayImageUrl } from './image-src.js'
import { getUnlocked } from './privateKeySession.js'
import { imageInfo, openBytes, postImageInfo, sealBytes } from './sealedBox.js'

const SIGNATURES = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/gif', [0x47, 0x49, 0x46, 0x38]],
  ['image/webp', [0x52, 0x49, 0x46, 0x46, -1, -1, -1, -1, 0x57, 0x45, 0x42, 0x50]]
]
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** The image type found in the first bytes, or null. */
export function imageTypeOf(bytes) {
  const found = SIGNATURES.find(([, sig]) => sig.every((b, i) => b === -1 || bytes[i] === b))
  return found ? found[0] : null
}

/** The file id of a sealed file: the UUID that starts its name (`<file id>.sealed`, the store may add a suffix). */
export function fileIdOf(url) {
  const name = String(url).split('?')[0].split('/').pop() || ''
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(name)?.[0] ?? null
}

/** Seals image bytes for a post of a locked draft. Returns the new file id and the sealed bytes. */
export async function sealImage(publicJwk, draftId, postId, bytes) {
  const fileId = crypto.randomUUID()
  return { fileId, sealed: await sealBytes(publicJwk, postImageInfo(draftId, postId, fileId), bytes) }
}

/**
 * Opens a sealed file of the post `postId` as an image Blob. A file the browser sealed is bound to its post; a file the
 * server sealed (an image from a link, from an AI app or from this editor) only to its draft, since the server is not
 * told the post. Throws when it opens neither way or is not an image.
 */
export async function openImage(privateKey, draftId, postId, url, sealed) {
  const fileId = fileIdOf(url)
  let bytes
  try {
    bytes = await openBytes(privateKey, postImageInfo(draftId, postId, fileId), sealed)
  } catch {
    // The error is not read: only the draft's place is tried next.
    bytes = await openBytes(privateKey, imageInfo(draftId, fileId), sealed)
  }
  const type = imageTypeOf(bytes)
  if (!type) throw new Error('This file is not an image')
  return new Blob([bytes], { type })
}

/** Seals an image file (already resized) to the unlocked key and uploads only the sealed bytes. Resolves to the stored URL. */
export async function uploadSealedImage(file, draftId, postId) {
  const key = getUnlocked()
  if (!key) throw new Error('Unlock your private drafts to add images')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!imageTypeOf(bytes)) throw new Error('Only PNG, JPEG, WebP and GIF images can be added')
  const { fileId, sealed } = await sealImage(key.publicJwk, draftId, postId, bytes)
  bytes.fill(0)
  return imagesApi.uploadSealed(draftId, fileId, sealed)
}

// Opened files of this page: `<draft>|<post>|<url>` -> Promise<Blob>. Cleared when the editor closes.
const opened = new Map()

function openOnce(draftId, postId, url) {
  const key = `${draftId}|${postId}|${url}`
  if (!opened.has(key)) {
    const run = (async () => {
      const privateKey = getUnlocked()?.privateKey
      if (!privateKey) throw new Error('Locked')
      const res = await fetch(displayImageUrl(url), { credentials: 'same-origin' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return openImage(privateKey, draftId, postId, url, new Uint8Array(await res.arrayBuffer()))
    })()
    run.then(null, () => { opened.delete(key) }) // a failure may be tried again later
    opened.set(key, run)
  }
  return opened.get(key)
}

/** Which of these sealed files are GIFs: their address does not say it, so they are opened. One that does not open is left out. */
export async function sealedGifs(draftId, postId, urls) {
  const blobs = await Promise.allSettled(urls.map((url) => openOnce(draftId, postId, url)))
  return urls.filter((_, index) => blobs[index].value?.type === 'image/gif')
}

// Download addresses still alive: revoked after a delay (a revoke right after the click can drop the download in Safari and
// Firefox), or when the editor closes.
const downloads = new Set()
const DOWNLOAD_REVOKE_MS = 1500

/** Forgets every opened file and frees any download address still alive. */
export function forgetOpenedImages() {
  opened.clear()
  for (const href of downloads) URL.revokeObjectURL(href)
  downloads.clear()
}

/** The opened image of a sealed file: `{ blob }` once open, `{ failed: true }` when it does not open, `{}` meanwhile. */
export function useOpenedImage(draftId, postId, url) {
  const [state, setState] = useState({ key: null })
  const key = `${draftId}|${postId}|${url}`
  useEffect(() => {
    if (!draftId || !url) return undefined
    let live = true
    openOnce(draftId, postId, url).then(
      (blob) => live && blob instanceof Blob && setState({ key, blob }),
      () => live && setState({ key, failed: true })
    )
    return () => { live = false }
  }, [draftId, postId, url, key])
  if (state.key !== key) return {}
  return state.blob ? { blob: state.blob } : { failed: Boolean(state.failed) }
}

/** Saves an opened image as a plain file, for posting to X. */
export function downloadImage(blob, name = 'image') {
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = `${name}.${EXTENSIONS[blob.type] || 'png'}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  downloads.add(href)
  setTimeout(() => {
    if (downloads.delete(href)) URL.revokeObjectURL(href)
  }, DOWNLOAD_REVOKE_MS)
}
