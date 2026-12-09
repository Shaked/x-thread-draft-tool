// Locked drafts (E273 task H16, #394; plan docs/plans/revisions-and-encryption.md sections 3.2 C, 3.3, 3.5, 3.6).
// A locked draft row has `locked = true`. Its title column is '' (no title) or the JSON of a sealed value, and each post is
// { id, sealed, xlen, images }: `sealed` holds { text, embeddedTweet } sealed in the browser to the user's public key
// (src/utils/sealedBox.js, place `xt-post|<draft id>|<post id>`), `xlen` is the X length, images stay plain URLs.
// The server never opens a sealed value: it checks shapes, moves whole posts and copies ciphertext.
// The browser (a signed-in session, not viewing as) reads the sealed form; every other caller gets the structure only.
import { HttpError } from './http.js'
import { isSealed } from '../src/utils/sealedBox.js'
import { isBlobUrl } from './draft-images.js'

// English, then Hebrew (#394 PR B): an AI app relays it in the user's language.
export const LOCKED_MESSAGE = 'This draft is locked. Open it in the browser to read it. הטיוטה הזאת נעולה. פתחו אותה בדפדפן כדי לקרוא אותה.'
// #397: the share link of a locked draft is made and opened in the browser; an AI app or an agent's fetch gets this (EN, then HE).
export const PRIVATE_LINK = 'This draft is private. Open the link in a browser. הטיוטה הזאת פרטית. פתחו את הקישור בדפדפן.'
export const PRIVATE_LINK_CREATE =
  `${PRIVATE_LINK} A share link for a locked draft is made in the browser: ask the user to open the draft and use Share. ` +
  'קישור שיתוף לטיוטה נעולה נוצר בדפדפן: בקשו מהמשתמש לפתוח את הטיוטה וללחוץ על שיתוף.'
export const LOCKED_IMAGE_ERROR = 'This draft is locked. Add an image to it from a public URL (add_image_from_url with url), or in the browser.'
const MAX_XLEN = 10000 // a 4000-character post of weight-2 characters is 8000 as X counts it
const POST_KEYS = new Set(['id', 'sealed', 'xlen', 'images'])
// A locked post id is part of the HKDF info and is shown in the structure answers: a short id of safe characters only.
const POST_ID = /^[A-Za-z0-9_-]{1,64}$/

/** The browser: a signed-in session of the user itself. AI apps, API tokens, CI and view-as are not. */
export const isBrowser = (session) => session?.via === 'session' && !session.viewAs

/**
 * True when a write body is for a locked draft: a sealed title, or a post with `sealed`. For the browser a null title is one
 * too (it clears a locked title; a normal title is a string, never null); for any other caller it stays a plain 400.
 */
export function bodyIsSealed(body, fromBrowser) {
  return (body.title === null && fromBrowser) || (body.title !== null && typeof body.title === 'object')
    || (Array.isArray(body.posts) && body.posts.some((post) => post !== null && typeof post === 'object' && 'sealed' in post))
}

/** Only the browser writes sealed content; it is refused before anything is read. */
export function requireBrowserForSealed(session) {
  if (!isBrowser(session)) throw new HttpError(403, 'Only the browser writes a locked draft.')
}

/** A sealed title for the title column: undefined stays undefined (no change), null is '' (no title). */
export function lockedTitle(title) {
  if (title === undefined) return undefined
  if (title === null) return ''
  if (!isSealed(title)) throw new HttpError(400, 'title of a locked draft must be sealed in the browser')
  return JSON.stringify({ v: title.v, epk: title.epk, n: title.n, c: title.c })
}

/** The posts of a locked draft write: every post whole, as { id, sealed, xlen, images? }. Plain text is refused. */
export function lockedPosts(posts) {
  if (!Array.isArray(posts) || posts.length === 0) throw new HttpError(400, 'posts of a locked draft must be a non-empty array')
  const checked = posts.map((post) => {
    if (post === null || typeof post !== 'object' || Array.isArray(post) || typeof post.id !== 'string' || !POST_ID.test(post.id)) {
      throw new HttpError(400, 'each post of a locked draft must be an object with an id of 1 to 64 letters, digits, _ or -')
    }
    if (Object.keys(post).some((key) => !POST_KEYS.has(key))) throw new HttpError(400, 'A post of a locked draft has id, sealed, xlen and images: its text must be sealed in the browser')
    if (!isSealed(post.sealed)) throw new HttpError(400, 'sealed is not a sealed value')
    if (!Number.isInteger(post.xlen) || post.xlen < 0 || post.xlen > MAX_XLEN) throw new HttpError(400, `xlen must be a whole number from 0 to ${MAX_XLEN}`)
    const { v, epk, n, c } = post.sealed
    return { id: post.id, sealed: { v, epk, n, c }, xlen: post.xlen, ...(post.images !== undefined ? { images: checkedImages(post.images) } : {}) }
  })
  return checkUniqueIds(checked, 'each post of a locked draft needs its own id')
}

// An image entry of a locked post: only { url } with an https address (or a file of this app's store: the local dev store is
// http), so nothing else rides along in plain form.
// A plain post's image also keeps the browser's own fields (`uploadMethod`, `sourceUrl`; the export reads sourceUrl); a locked one is { url } only.
const PLAIN_IMAGE_KEYS = new Set(['url', 'uploadMethod', 'sourceUrl'])
const validImage = (image, plain) =>
  (plain && typeof image === 'string') || // a plain post may hold a bare address, as older drafts and the export do
  (plain && image !== null && typeof image === 'object' && !Array.isArray(image) && typeof image.url === 'string'
    && Object.keys(image).every((key) => PLAIN_IMAGE_KEYS.has(key))
    && ['uploadMethod', 'sourceUrl'].every((key) => image[key] === undefined || typeof image[key] === 'string')) ||
  (!plain && image !== null && typeof image === 'object' && !Array.isArray(image) && Object.keys(image).length === 1
    && typeof image.url === 'string' && image.url.length <= 2048 && (/^https:\/\/[^\s]+$/.test(image.url) || isBlobUrl(image.url)))

/** The one image rule of every post, plain or sealed: an array of at most 4 { url } entries. Returns copies. */
export function checkedImages(images, plain = false) {
  if (!(Array.isArray(images) && images.length <= 4 && images.every((image) => validImage(image, plain)))) {
    throw new HttpError(400, plain
      ? 'images must be an array of at most 4 entries, each an address string or { url, uploadMethod?, sourceUrl? } with string values'
      : 'images must be an array of at most 4 entries, each { url } with an https address')
  }
  return images.map((image) => (plain ? (typeof image === 'string' ? image : { ...image }) : { url: image.url }))
}

/** The one id rule of every post list: no two posts share an id. */
export function checkUniqueIds(posts, message = 'each post needs its own id') {
  if (new Set(posts.map((post) => post.id)).size !== posts.length) throw new HttpError(400, message)
  return posts
}

/** The stored title as the browser reads it: null for no title, else the sealed value. */
export function readTitle(stored) {
  if (typeof stored !== 'string' || stored === '') return null
  try {
    const value = JSON.parse(stored)
    return isSealed(value) ? value : null
  } catch {
    return null
  }
}

/** True when a whole state (title column, posts) is in the locked format: a restore into a locked draft must keep it. */
export function isLockedState(title, posts) {
  if (title !== '' && readTitle(title) === null) return false
  try {
    return lockedPosts(posts).length === posts.length && posts.every((post) => Array.isArray(post.images))
  } catch {
    return false
  }
}

const imageCount = (post) => (Array.isArray(post?.images) ? post.images.length : 0)

/**
 * The structure of a locked draft, for every caller but the browser. An allowlist: counts, flags, times, ids and the
 * X length of each post; never a title, a sealed value or an image URL.
 */
export function structureOf(draft) {
  const posts = Array.isArray(draft.posts) ? draft.posts : []
  return {
    id: draft.id,
    user_id: draft.user_id, // the caller's own id: MCP tools check that the draft is theirs
    locked: true,
    message: LOCKED_MESSAGE,
    is_published: draft.is_published,
    published_at: draft.published_at,
    created_at: draft.created_at,
    updated_at: draft.updated_at,
    version: draft.version,
    post_count: posts.length,
    posts: posts.map((post, i) => ({ id: post?.id, index: i + 1, x_length: Number.isInteger(post?.xlen) ? post.xlen : 0, image_count: imageCount(post) }))
  }
}

/** A draft row as `session` may see it: unchanged when not locked, the sealed form for the browser, else the structure. */
export function shownDraft(session, draft) {
  if (!draft?.locked) return draft
  if (isBrowser(session)) return { ...draft, title: readTitle(draft.title) }
  return structureOf(draft)
}

/** Routes that would hand out or copy the text (export, duplicate, share links) refuse a locked draft. */
export function refuseLocked(draft, message) {
  if (draft?.locked) throw new HttpError(409, message)
}
