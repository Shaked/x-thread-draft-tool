import { createHmac, timingSafeEqual } from 'node:crypto'
import { blobKey, isPrivateBlobUrl } from './draft-images.js'
import { imageUrlsFrom } from './draft-images.js'

// Short-lived signed links to private images (#387), for readers who are not the owner: the share page and the MCP
// thread view. `<origin>/api/images/<uid>/<draft>/<file>?exp=<unix seconds>&sig=<hex>`. The signature is an HMAC-SHA256
// of the key and the expiry, with a key derived from the server secret that has its own label, so it cannot be
// confused with a session token. A link names one file and works for 10 minutes; it carries no user.
export const LINK_SECONDS = 600
const KEY_PATH = /^drafts\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([A-Za-z0-9._-]+)$/

function mac(key, exp) {
  const secret = process.env.SESSION_SECRET
  if (!secret) throw new Error('SESSION_SECRET is not set')
  const derived = createHmac('sha256', secret).update('image-link-v1').digest()
  return createHmac('sha256', derived).update(`${key}\n${exp}`).digest('hex')
}

/** The private-store key of an image URL stored in a draft, or null (public images and other URLs have none). */
function privateKeyOf(url) {
  return typeof url === 'string' && isPrivateBlobUrl(url) ? blobKey(url) : null
}

/** The app path of a private key: `/api/images/<uid>/<draft>/<file>`. */
function appPath(key) {
  return `/api/${key.replace(/^drafts\//, 'images/')}`
}

/**
 * A signed absolute link for a stored image URL, or the URL itself when it is not a private file of `uid`, the owner of the
 * draft that holds it. A draft can hold any URL a user types, so a key under another user's folder is never signed.
 */
export function signedImageUrl(url, origin, uid, now = Date.now()) {
  const key = privateKeyOf(url)
  if (key === null || !KEY_PATH.test(key) || !key.startsWith(`drafts/${uid}/`)) return url
  const exp = Math.floor(now / 1000) + LINK_SECONDS
  return `${origin}${appPath(key)}?exp=${exp}&sig=${mac(key, exp)}`
}

/** True when `exp` and `sig` are a live signature for this key. Constant-time compare; never throws. */
export function verifyLink(key, exp, sig, now = Date.now()) {
  try {
    if (!/^\d{1,12}$/.test(String(exp)) || !/^[0-9a-f]{64}$/.test(String(sig))) return false
    if (Number(exp) * 1000 < now) return false
    return timingSafeEqual(Buffer.from(mac(key, exp), 'hex'), Buffer.from(sig, 'hex'))
  } catch {
    return false
  }
}

/** Posts of a draft of `uid` with every private image URL of that user replaced by a signed link (a copy; the stored posts are untouched). */
export function signPosts(posts, origin, uid) {
  if (!Array.isArray(posts) || imageUrlsFrom(posts).every((url) => privateKeyOf(url) === null)) return posts
  const swap = (img) => (typeof img === 'string' ? signedImageUrl(img, origin, uid) : img && typeof img.url === 'string' ? { ...img, url: signedImageUrl(img.url, origin, uid) } : img)
  return posts.map((post) => (Array.isArray(post?.images) ? { ...post, images: post.images.map(swap) } : post))
}

/** The origin signed links point at: PUBLIC_APP_URL, else the request's own origin. */
export function linkOrigin(request) {
  return (process.env.PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/$/, '')
}

/** True when any post holds an image of the private store. */
export function hasPrivateImage(posts) {
  return Array.isArray(posts) && imageUrlsFrom(posts).some((url) => privateKeyOf(url) !== null)
}
