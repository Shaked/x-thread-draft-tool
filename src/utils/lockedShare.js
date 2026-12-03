// Private drafts, step 3 (#397, plan docs/plans/revisions-and-encryption.md section 3.3). The share link of a locked draft.
// The browser opens the draft with the unlocked key, makes a random share key, encrypts a snapshot of the draft with it
// (AES-256-GCM, WebCrypto only) and uploads only the ciphertext. The link is /x-thread-preview/<token>#k=<share key>: a
// browser never sends the part after #, so the server cannot open the snapshot. The recipient's browser decrypts it.
// Not in the snapshot: images (a locked draft's image files are sealed to the owner's key; the recipient has no key for them).
import { openJson, postInfo, titleInfo } from './sealedBox'

const PLACE = 'xt-share|v1' // bound as additional data: a snapshot made for another purpose does not open
const PAD = 64
const KEY_BYTES = 32
const NONCE_BYTES = 12
const enc = new TextEncoder()
const dec = new TextDecoder()
const subtle = () => globalThis.crypto.subtle

const toB64u = (bytes) => {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64u = (str) => Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0))

/** The share key could not open the snapshot: a missing, wrong or damaged key looks the same on purpose. */
export class ShareKeyError extends Error {
  constructor(message = 'This link does not open with its key') {
    super(message)
    this.name = 'ShareKeyError'
  }
}

/** A random 256-bit share key, base64url (43 characters). It goes only into the part of the link after #. */
export const newShareKey = () => toB64u(globalThis.crypto.getRandomValues(new Uint8Array(KEY_BYTES)))

/** The key in a `location.hash` like `#k=<key>`, or null when it is missing or not a 43-character base64url key. */
export function shareKeyFromHash(hash) {
  const match = /^#k=([A-Za-z0-9_-]{43})$/.exec(typeof hash === 'string' ? hash : '')
  return match ? match[1] : null
}

/** The link to give out. */
export const lockedShareLink = (origin, token, key) => `${origin.replace(/\/$/, '')}/x-thread-preview/${token}#k=${key}`

const aesKey = (key, usage) => subtle().importKey('raw', fromB64u(key), 'AES-GCM', false, [usage])

/** Encrypts a snapshot `{ title, posts: [{ id, text, embeddedTweet }] }` with the share key: { v: 1, n, c }. */
export async function encryptSnapshot(key, snapshot) {
  const json = enc.encode(JSON.stringify(snapshot))
  const padded = new Uint8Array(Math.max(1, Math.ceil(json.length / PAD)) * PAD).fill(0x20) // JSON.parse ignores trailing spaces
  padded.set(json)
  const n = globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const c = await subtle().encrypt({ name: 'AES-GCM', iv: n, additionalData: enc.encode(PLACE) }, await aesKey(key, 'encrypt'), padded)
  return { v: 1, n: toB64u(n), c: toB64u(new Uint8Array(c)) }
}

/** Opens what `encryptSnapshot` made. Any failure (no key, a wrong key, a changed value) is a ShareKeyError. */
export async function decryptSnapshot(key, box) {
  try {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key) || box?.v !== 1) throw new ShareKeyError()
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64u(box.n), additionalData: enc.encode(PLACE) }, await aesKey(key, 'decrypt'), fromB64u(box.c))
    return JSON.parse(dec.decode(plain))
  } catch {
    throw new ShareKeyError()
  }
}

/** The snapshot of a locked draft as the browser reads it (`draft.title` sealed or null, `posts[].sealed`), opened with the private key. */
export async function openedSnapshot(draft, privateKey) {
  const title = draft.title ? await openJson(privateKey, titleInfo(draft.id), draft.title) : ''
  const posts = []
  for (const post of draft.posts) {
    const { text, embeddedTweet } = await openJson(privateKey, postInfo(draft.id, post.id), post.sealed)
    posts.push({ id: post.id, text, embeddedTweet: embeddedTweet ?? null })
  }
  return { title, posts }
}
