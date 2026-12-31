import { imageUrlOf } from './clipboard.js'

// The files a post takes: at most 4 images, as on X, and 4 MB each after the resize (the server's limit).
export const MAX_IMAGES = 4
export const MAX_FILE_BYTES = 4 * 1024 * 1024

const isGifUrl = (url) => /^data:image\/gif/i.test(url) || /\.gif(?:[?#]|$)/i.test(url)

/**
 * What adding `files` to a post does, before anything is uploaded: `kept` are the files that fit, and `notes` say what the
 * writer must know first (files that do not fit, a GIF next to other images). `gifs` are the GIFs whose address does not say so. `replace` is the `{ url }` of the image one file takes the place of; when it has left the post, the file needs room like any other.
 */
export function planOf(images, files, { replace = null, sending = 0, gifs = [] } = {}) {
  const urls = images.map(imageUrlOf)
  const swap = Boolean(replace) && urls.includes(replace.url)
  const others = swap ? urls.filter((url) => url !== replace.url) : urls
  const free = swap ? 1 : Math.max(0, MAX_IMAGES - urls.length - sending)
  const kept = files.slice(0, free)
  const notes = []
  if (files.length > free) {
    notes.push(free === 0
      ? `This post already has ${MAX_IMAGES} images, the most X allows.`
      : `This post has room for ${free} more ${free === 1 ? 'image' : 'images'}. You chose ${files.length}.`)
  }
  const gif = kept.some((file) => file.type === 'image/gif') || others.some((url) => gifs.includes(url) || isGifUrl(String(url)))
  if (kept.length > 0 && gif && kept.length + others.length > 1) notes.push('X shows a GIF only when it is alone in a post, with no other image.')
  return { kept, notes }
}

/** The images with `image` in the place of `target` ({ url, index }); added at the end when that image has left the post. */
export function replaceImage(images, target, image) {
  const at = imageUrlOf(images[target.index]) === target.url ? target.index : images.findIndex((one) => imageUrlOf(one) === target.url)
  return at < 0 ? [...images, image].slice(0, MAX_IMAGES) : images.map((one, index) => (index === at ? image : one))
}

// Uploads of each post on this page, outside React: switching between Edit and Mark mode keeps an upload that runs and a file that failed.
const EMPTY = { checking: 0, sending: 0, fetching: false, failed: [], ask: null, error: null }
const uploads = new Map()
const listeners = new Set()

let session = 0

/** Which editor is open: an upload that ends after `forgetUploads` changes nothing. */
export const uploadSession = () => session
/** Drops the files and messages of the editor that closes. */
export function forgetUploads() {
  session += 1
  uploads.clear()
}

export const uploadsOf = (key) => uploads.get(key) ?? EMPTY
export function setUploads(key, update) {
  uploads.set(key, { ...uploadsOf(key), ...update(uploadsOf(key)) })
  listeners.forEach((listener) => listener())
}
export function watchUploads(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
