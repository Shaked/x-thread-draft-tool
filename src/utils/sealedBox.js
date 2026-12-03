// Private drafts, step 2 (#394, plan docs/plans/revisions-and-encryption.md section 3.6). A value sealed to the user's
// P-256 public key with WebCrypto only, so the same code runs in the browser and in Node:
// a fresh ephemeral key pair, ECDH with the public key, HKDF-SHA-256 with `info` (which binds the value to its place),
// then AES-256-GCM over the JSON, padded with spaces to a 64-byte step. Only the private key opens it.
// The sealed form is { v: 1, epk, n, c }: epk is the ephemeral public key (raw, 65 bytes), n the 12-byte nonce, c the
// ciphertext with its tag; all base64url. The server only seals (AI writes, images from a URL, the key proof); it never opens.
const VERSION = 1
const PAD = 64
const EPK_BYTES = 65
const NONCE_BYTES = 12
const TAG_BYTES = 16
const MAX_PLAIN_BYTES = 16384 // the padded JSON; a 4000-character post is at most 12000 bytes of UTF-8
const enc = new TextEncoder()
const dec = new TextDecoder()
const subtle = () => globalThis.crypto.subtle
const CURVE = { name: 'ECDH', namedCurve: 'P-256' }

class SealedBoxError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SealedBoxError'
    this.code = code
  }
}

/** The place a post's text is bound to: a sealed post moved to another post or draft does not open. */
export const postInfo = (draftId, postId) => `xt-post|${draftId}|${postId}`
/** The place of a locked draft's title. Its own prefix, since a post id can be any string. */
export const titleInfo = (draftId) => `xt-title|${draftId}`
/** The place of a key proof (server/routes/keys.js). */
export const proofInfo = (userId) => `xt-keyproof|${userId}`
/** The place of an image file of a locked draft: `fileId` is the UUID that starts the file name (server/routes/images.js). */
export const imageInfo = (draftId, fileId) => `xt-image|${draftId}|${fileId}`
/** The place of an image file the browser sealed (#398): also bound to its post, so it does not open in another post or draft. */
export const postImageInfo = (draftId, postId, fileId) => `xt-post-image|${draftId}|${postId}|${fileId}`

function toB64u(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function fromB64u(str) {
  const b = atob(str.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}
const b64uBytes = (str) => (typeof str === 'string' && /^[A-Za-z0-9_-]+$/.test(str) && str.length % 4 !== 1 ? Math.floor((str.length * 3) / 4) : -1)

/** True when `value` has the sealed shape: the exact keys, the version, and sizes a real seal has. It cannot tell whether it opens. */
export function isSealed(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value)
  if (keys.length !== 4 || !['v', 'epk', 'n', 'c'].every((key) => keys.includes(key)) || value.v !== VERSION) return false
  const body = b64uBytes(value.c) - TAG_BYTES
  return b64uBytes(value.epk) === EPK_BYTES && b64uBytes(value.n) === NONCE_BYTES && body >= PAD && body <= MAX_PLAIN_BYTES && body % PAD === 0
}

async function boxKey(shared, info, usage) {
  const base = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) },
    base, { name: 'AES-GCM', length: 256 }, false, [usage]
  )
}

/** A fresh ephemeral key pair against `publicJwk` ({ x, y } of P-256): the AES key for `info`, the raw epk and a nonce. */
async function ephemeralBox(publicJwk, info) {
  let recipient
  try {
    recipient = await subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: publicJwk?.x, y: publicJwk?.y, ext: true }, CURVE, true, [])
  } catch {
    throw new SealedBoxError('BAD_KEY', 'The public key is not valid')
  }
  const ephemeral = await subtle().generateKey(CURVE, false, ['deriveBits'])
  const shared = await subtle().deriveBits({ name: 'ECDH', public: recipient }, ephemeral.privateKey, 256)
  const n = globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const epk = new Uint8Array(await subtle().exportKey('raw', ephemeral.publicKey))
  return { key: await boxKey(shared, info, 'encrypt'), epk, n }
}

/** Seals the JSON of `value` to `publicJwk` ({ x, y } of P-256) for the place `info`. */
export async function sealJson(publicJwk, info, value) {
  const json = enc.encode(JSON.stringify(value))
  const padded = new Uint8Array(Math.max(1, Math.ceil(json.length / PAD)) * PAD).fill(0x20) // JSON.parse ignores trailing spaces
  padded.set(json)
  if (padded.length > MAX_PLAIN_BYTES) throw new SealedBoxError('TOO_LONG', 'This text is too long to seal')
  const { key, epk, n } = await ephemeralBox(publicJwk, info)
  const c = await subtle().encrypt({ name: 'AES-GCM', iv: n }, key, padded)
  padded.fill(0)
  json.fill(0)
  return { v: VERSION, epk: toB64u(epk), n: toB64u(n), c: toB64u(new Uint8Array(c)) }
}

/**
 * Seals bytes (an image file of a locked draft) the same way, as one binary value: the raw epk (65 bytes), the nonce
 * (12 bytes), then the ciphertext with its tag. Not padded: the file size shows, as an image's size does in any case.
 */
export async function sealBytes(publicJwk, info, bytes) {
  const { key, epk, n } = await ephemeralBox(publicJwk, info)
  const c = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: n }, key, bytes))
  const out = new Uint8Array(EPK_BYTES + NONCE_BYTES + c.length)
  out.set(epk)
  out.set(n, EPK_BYTES)
  out.set(c, EPK_BYTES + NONCE_BYTES)
  return out
}

/** Opens what `sealBytes` made with the private ECDH `CryptoKey` for the place `info`. Any failure is OPEN_FAILED. */
export async function openBytes(privateKey, info, sealed) {
  try {
    const epk = await subtle().importKey('raw', sealed.slice(0, EPK_BYTES), CURVE, false, [])
    const shared = await subtle().deriveBits({ name: 'ECDH', public: epk }, privateKey, 256)
    const n = sealed.slice(EPK_BYTES, EPK_BYTES + NONCE_BYTES)
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: n }, await boxKey(shared, info, 'decrypt'), sealed.slice(EPK_BYTES + NONCE_BYTES)))
  } catch {
    throw new SealedBoxError('OPEN_FAILED', 'This file does not open with your key')
  }
}

/** Opens a sealed value with the private ECDH `CryptoKey` (deriveBits) for the place `info`. Any failure is OPEN_FAILED. */
export async function openJson(privateKey, info, sealed) {
  if (!isSealed(sealed)) throw new SealedBoxError('OPEN_FAILED', 'This value is not sealed')
  try {
    const epk = await subtle().importKey('raw', fromB64u(sealed.epk), CURVE, false, [])
    const shared = await subtle().deriveBits({ name: 'ECDH', public: epk }, privateKey, 256)
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64u(sealed.n) }, await boxKey(shared, info, 'decrypt'), fromB64u(sealed.c))
    return JSON.parse(dec.decode(plain))
  } catch {
    // A wrong key, a wrong place or a changed value look the same on purpose.
    throw new SealedBoxError('OPEN_FAILED', 'This value does not open with your key')
  }
}
