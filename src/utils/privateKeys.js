// Private drafts, step 1 (#393, plan docs/plans/revisions-and-encryption.md sections 3.2 C and 3.6).
// The user's ECDH P-256 key pair, made and kept only in the browser with WebCrypto (no library).
// The private key is stored only as two AES-256-GCM wraps: one under a passphrase (PBKDF2-SHA-256),
// one under a recovery code (HKDF-SHA-256). Nothing here talks to the server; no code calls it yet.
// Every function that wraps or unwraps takes the user id: it is part of the AES-GCM additional data,
// so a wrap cannot be moved to another user or passed off as the other kind.
import { WORDS } from './wordlist.js'
import { openJson, proofInfo } from './sealedBox.js'

// OWASP Password Storage Cheat Sheet figure for PBKDF2-HMAC-SHA-256, as stated in issue #393.
export const DEFAULT_ITERATIONS = 600000
const MAX_ITERATIONS = 10000000 // same cap the server applies (server/routes/keys.js)
const MIN_ITERATIONS = 600000 // same floor the server applies; checked on write and on read
// Tests use a small count so they run fast. Only a test build (Vite MODE 'test') reads the override; a production
// build ignores it, and it is not exported.
const iterationFloor = () => {
  const override = import.meta.env?.MODE === 'test' ? globalThis.__XT_TEST_MIN_ITERATIONS__ : undefined
  return Number.isInteger(override) && override >= 1 ? override : MIN_ITERATIONS
}
const TAG_BITS = 128
const MIN_PASSPHRASE_LENGTH = 16
const GENERATED_WORDS = 6
const RECOVERY_CODE_LENGTH = 24
// Crockford base32: no I, L, O, U.
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const VERSION = 1
const SALT_BYTES = 16
const IV_BYTES = 12
const enc = new TextEncoder()
const dec = new TextDecoder()

export class PrivateKeyError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PrivateKeyError'
    this.code = code
  }
}
const fail = (code, message) => { throw new PrivateKeyError(code, message) }
const subtle = () => globalThis.crypto.subtle

// ---------- small helpers ----------
function toB64u(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function fromB64u(str) {
  // A length of 1 more than a multiple of 4 is never valid base64; atob would throw a DOMException.
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str) || str.length % 4 === 1) fail('BAD_RECORD', 'Malformed key record')
  const b = atob(str.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}
const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))

// Uniform integer in [0, n) by rejection sampling over 32 bits: no modulo bias.
function uniformIndex(n) {
  const limit = 0x100000000 - (0x100000000 % n)
  const buf = new Uint32Array(1)
  for (;;) {
    globalThis.crypto.getRandomValues(buf)
    if (buf[0] < limit) return buf[0] % n
  }
}

// ---------- secrets ----------
export function generatePassphrase(count = GENERATED_WORDS) {
  const out = []
  for (let i = 0; i < count; i++) out.push(WORDS[uniformIndex(WORDS.length)])
  return out.join(' ')
}

export function generateRecoveryCode() {
  let s = ''
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) s += CROCKFORD[uniformIndex(CROCKFORD.length)]
  return s.match(/.{4}/g).join('-') // shown as 6 groups of 4
}

// Accepts any case, spaces or dashes, and the Crockford look-alikes (O=0, I and L=1).
export function parseRecoveryCode(input) {
  const s = String(input ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (s.length !== RECOVERY_CODE_LENGTH || [...s].some((c) => !CROCKFORD.includes(c))) {
    fail('BAD_RECOVERY_CODE', 'That recovery code does not look right')
  }
  return s
}

const normalizePassphrase = (p) => String(p).normalize('NFKC')
const normalizeForList = (p) => p.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

// A typed passphrase: at least 16 characters, at least 6 different ones, not in the bundled list.
// A generated passphrase passes this too. The list is loaded only when this runs.
export async function checkPassphrase(passphrase) {
  const p = normalizePassphrase(passphrase)
  if ([...p].length < MIN_PASSPHRASE_LENGTH) return { ok: false, reason: 'too_short' }
  if (new Set(p).size < 6) return { ok: false, reason: 'too_repetitive' }
  const { COMMON_PASSWORDS } = await import('./commonPasswords.js')
  if (COMMON_PASSWORDS.has(normalizeForList(p))) return { ok: false, reason: 'common' }
  return { ok: true }
}
async function requireStrong(passphrase) {
  const r = await checkPassphrase(passphrase)
  if (!r.ok) fail('WEAK_PASSPHRASE', `Passphrase refused: ${r.reason}`)
}

// ---------- wrapping ----------
const aad = (kind, userId) => enc.encode(`xt-private-keys v${VERSION} ${kind} ${userId}`)

function checkIterations(n) {
  if (!Number.isInteger(n) || n < iterationFloor() || n > MAX_ITERATIONS) fail('BAD_RECORD', 'Bad iteration count')
}
function requireUser(userId) {
  if (typeof userId !== 'string' || !userId) fail('BAD_ARGUMENT', 'A user id is required')
}

async function passphraseKey(passphrase, salt, iterations) {
  const base = await subtle().importKey('raw', enc.encode(normalizePassphrase(passphrase)), 'PBKDF2', false, ['deriveKey'])
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  )
}
async function recoveryKey(code, salt) {
  const base = await subtle().importKey('raw', enc.encode(parseRecoveryCode(code)), 'HKDF', false, ['deriveKey'])
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('xt-private-keys recovery') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  )
}

// wrapped string = base64url( version(1) | [recovery only: salt(16)] | iv(12) | ciphertext+tag )
async function seal(key, kind, userId, jwk, salt) {
  const iv = randomBytes(IV_BYTES)
  const plain = enc.encode(JSON.stringify({ d: jwk.d, x: jwk.x, y: jwk.y }))
  let ct
  try {
    ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(kind, userId), tagLength: TAG_BITS }, key, plain))
  } finally {
    plain.fill(0)
  }
  const head = salt ? [Uint8Array.of(VERSION), salt, iv] : [Uint8Array.of(VERSION), iv]
  const out = new Uint8Array(head.reduce((n, a) => n + a.length, ct.length))
  let o = 0
  for (const part of [...head, ct]) { out.set(part, o); o += part.length }
  return toB64u(out)
}
// Returns the parts; the AES-GCM open happens in open().
function parse(wrapped, withSalt) {
  const b = fromB64u(wrapped)
  const min = 1 + (withSalt ? SALT_BYTES : 0) + IV_BYTES + 16
  if (b.length < min || b[0] !== VERSION) fail('BAD_RECORD', 'Unknown key format')
  let o = 1
  const salt = withSalt ? b.slice(o, (o += SALT_BYTES)) : null
  const iv = b.slice(o, (o += IV_BYTES))
  return { salt, iv, ct: b.slice(o) }
}
async function open(key, kind, userId, iv, ct) {
  let plain
  try {
    plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: aad(kind, userId), tagLength: TAG_BITS }, key, ct))
  } catch {
    // Wrong secret, a changed blob, the wrong kind or the wrong user all look the same on purpose.
    fail('UNLOCK_FAILED', 'Could not unlock: wrong passphrase or recovery code, or the key data was changed')
  }
  let jwk
  try { jwk = JSON.parse(dec.decode(plain)) } catch { fail('BAD_RECORD', 'Malformed key data') } finally { plain.fill(0) }
  if (!jwk || ['d', 'x', 'y'].some((k) => typeof jwk[k] !== 'string')) fail('BAD_RECORD', 'Malformed key data')
  return { d: jwk.d, x: jwk.x, y: jwk.y }
}

function checkRecord(record) {
  const pk = record?.public_key
  if (!pk || pk.kty !== 'EC' || pk.crv !== 'P-256' || typeof pk.x !== 'string' || typeof pk.y !== 'string'
    || typeof record.wrapped_private !== 'string' || typeof record.wrapped_private_recovery !== 'string'
    || typeof record.salt !== 'string') fail('BAD_RECORD', 'Malformed key record')
  checkIterations(record.iterations)
}

// Unwraps the private JWK with the passphrase or the recovery code, then refuses unless the x, y
// inside the authenticated blob equal the server's public_key (plan section 3.6).
async function unwrapJwk({ record, passphrase, recoveryCode, userId }) {
  requireUser(userId)
  checkRecord(record)
  if (passphrase !== undefined && recoveryCode !== undefined) fail('BAD_ARGUMENT', 'Give a passphrase or a recovery code, not both')
  let jwk
  if (passphrase !== undefined) {
    const { iv, ct } = parse(record.wrapped_private, false)
    const salt = fromB64u(record.salt)
    if (salt.length !== SALT_BYTES) fail('BAD_RECORD', 'Malformed key record')
    jwk = await open(await passphraseKey(passphrase, salt, record.iterations), 'passphrase', userId, iv, ct)
  } else if (recoveryCode !== undefined) {
    const { salt, iv, ct } = parse(record.wrapped_private_recovery, true)
    jwk = await open(await recoveryKey(recoveryCode, salt), 'recovery', userId, iv, ct)
  } else fail('BAD_ARGUMENT', 'A passphrase or a recovery code is required')
  if (jwk.x !== record.public_key.x || jwk.y !== record.public_key.y) {
    fail('KEY_MISMATCH', 'Your key on our server was changed')
  }
  return jwk
}

// d goes in as a non-extractable key: exportKey('jwk', ...) on the result rejects.
async function importPrivate(jwk) {
  try {
    return await subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', d: jwk.d, x: jwk.x, y: jwk.y }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  } catch {
    fail('BAD_RECORD', 'Malformed key data')
  }
}
const publicOf = (jwk) => ({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y })

async function wrapPassphrase(jwk, passphrase, userId, iterations) {
  checkIterations(iterations)
  const salt = randomBytes(SALT_BYTES)
  const key = await passphraseKey(passphrase, salt, iterations)
  return { wrapped_private: await seal(key, 'passphrase', userId, jwk), salt: toB64u(salt), iterations }
}

// ---------- public API ----------
// Makes a key pair. `iterations` exists so tests can use a small number; callers leave it out.
export async function makeKeys({ passphrase, userId, iterations = DEFAULT_ITERATIONS }) {
  requireUser(userId)
  await requireStrong(passphrase)
  const pair = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const jwk = await subtle().exportKey('jwk', pair.privateKey)
  const recoveryCode = generateRecoveryCode()
  const recSalt = randomBytes(SALT_BYTES)
  const record = {
    public_key: publicOf(jwk),
    ...(await wrapPassphrase(jwk, passphrase, userId, iterations)),
    wrapped_private_recovery: await seal(await recoveryKey(recoveryCode, recSalt), 'recovery', userId, jwk, recSalt),
    created_at: new Date().toISOString()
  }
  return { record, recoveryCode, privateKey: await importPrivate(jwk) }
}

export async function unlock({ record, passphrase, recoveryCode, userId }) {
  const jwk = await unwrapJwk({ record, passphrase, recoveryCode, userId })
  return { privateKey: await importPrivate(jwk), publicJwk: publicOf(jwk) }
}

// The record rebuilt from known fields only: anything else in the object (an extra member from a server) is dropped.
const rebuilt = (record, wrap) => ({
  public_key: publicOf(record.public_key),
  wrapped_private: wrap.wrapped_private,
  wrapped_private_recovery: record.wrapped_private_recovery,
  salt: wrap.salt,
  iterations: wrap.iterations,
  created_at: record.created_at
})

// Re-wrap only: same key pair, same recovery wrap, new salt and IV.
export async function changePassphrase({ record, passphrase, newPassphrase, userId, iterations = DEFAULT_ITERATIONS }) {
  await requireStrong(newPassphrase)
  const jwk = await unwrapJwk({ record, passphrase, userId })
  return rebuilt(record, await wrapPassphrase(jwk, newPassphrase, userId, iterations))
}

// Unwraps with the code, then sets a new passphrase. Also returns the unlocked key.
export async function recoverWithCode({ record, recoveryCode, newPassphrase, userId, iterations = DEFAULT_ITERATIONS }) {
  await requireStrong(newPassphrase)
  const jwk = await unwrapJwk({ record, recoveryCode, userId })
  return {
    record: rebuilt(record, await wrapPassphrase(jwk, newPassphrase, userId, iterations)),
    privateKey: await importPrivate(jwk),
    publicJwk: publicOf(jwk)
  }
}

// #394: the server lets the wraps be replaced only with proof that this browser can open the key. It seals a random proof
// to the public key (POST /keys/me/challenge); the unlocked private key opens it here, and the proof goes with the PUT.
export async function keyProof({ privateKey, challenge, userId }) {
  requireUser(userId)
  let opened
  try {
    opened = await openJson(privateKey, proofInfo(userId), challenge)
  } catch {
    fail('PROOF_FAILED', 'Your key did not open the check from our server')
  }
  if (typeof opened?.proof !== 'string') fail('PROOF_FAILED', 'Your key did not open the check from our server')
  return opened.proof
}
