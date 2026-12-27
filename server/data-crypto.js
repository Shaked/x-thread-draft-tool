// Server-key encryption of draft text, step 1 (E273 task H13a1, #677; design note: #389, comment 7337347035).
// This module only READS and SEALS values; used by server/data-keys.js, the draft routes and the admin re-wrap and status (writes sealed since H13b).
// Hierarchy: DRAFT_MASTER_KEY_<m> (env) wraps one key per user (user_data_keys), which derives an AES-256-GCM key
// for the text and an HMAC key for "same text?" checks. A sealed value is `xenc1:<key_no>:<mac>:<payload>`.
// No key or value is ever logged or put in an error message; errors name the variable or the field, never a value.
import { createHash, timingSafeEqual } from 'node:crypto'

const subtle = globalThis.crypto.subtle
const enc = new TextEncoder()
const dec = new TextDecoder('utf-8', { ignoreBOM: true })

export const SEALED_RE = /^xenc1:[1-9][0-9]{0,5}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{38,}$/
/** The same pattern for Postgres (the collision scan and the keep-unchanged function use it). */
const SEALED_SQL_RE = '^xenc1:[1-9][0-9]{0,5}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]{38,}$'
const FIELDS = ['title', 'text', 'embeddedTweet', 'markQuote', 'markNote', 'ruleBody', 'ruleVerdict', 'markKind']

/** What a field belongs to, for error texts: a writing rule and a marker have no draft. */
export const ownerOf = (field) => (field === 'ruleBody' ? 'rule' : field === 'markKind' ? 'marker' : 'draft')

/** An error with the HTTP status a route should answer: 503 user key or master missing, 500 value does not open. */
export class DataCryptoError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'DataCryptoError'
    this.status = status
  }
}

const b64u = (bytes) => Buffer.from(bytes).toString('base64url')
const unb64u = (text) => new Uint8Array(Buffer.from(text, 'base64url'))
const concat = (...parts) => Uint8Array.from(parts.flatMap((part) => [...part]))

// ---- Master keys -------------------------------------------------------------------------------------------------

/** First 16 hex characters of SHA-256("x-thread master check v1" || key bytes). Tells nothing about the key. */
export function fingerprintOf(bytes) {
  return createHash('sha256').update('x-thread master check v1').update(bytes).digest('hex').slice(0, 16)
}

/**
 * The master keys in `env`: `{ masters: Map(no -> { no, fingerprint, key }), active }`. `active` is the highest
 * number, or null when none is set. A value that is not base64 of exactly 32 bytes is an error that names the
 * variable and never shows any part of the value. `key` is a non-extractable AES-GCM CryptoKey.
 */
export async function loadMasters(env = process.env) {
  const masters = new Map()
  for (const name of Object.keys(env).filter((n) => n.startsWith('DRAFT_MASTER_KEY_'))) {
    const match = /^DRAFT_MASTER_KEY_([1-9][0-9]{0,5})$/.exec(name)
    // A pasted value often ends in a newline or space: those are trimmed. Anything else that is not base64 is refused.
    const value = typeof env[name] === 'string' ? env[name].trim() : env[name]
    if (!match) throw new Error(`${name} is not a valid master key name (use DRAFT_MASTER_KEY_1, DRAFT_MASTER_KEY_2, ...)`)
    if (value === undefined || value === '') continue
    if (!/^[A-Za-z0-9+/]{43}=?$/.test(value)) throw new Error(`${name} must be base64 of exactly 32 bytes`)
    const bytes = new Uint8Array(Buffer.from(value, 'base64'))
    if (bytes.length !== 32) throw new Error(`${name} must be base64 of exactly 32 bytes`)
    const no = Number(match[1])
    masters.set(no, { no, fingerprint: fingerprintOf(bytes), key: await subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']) })
    bytes.fill(0)
  }
  return { masters, active: masters.size ? Math.max(...masters.keys()) : null }
}

// ---- User keys ---------------------------------------------------------------------------------------------------

/** 32 fresh random bytes: a user key before it is wrapped. */
export const newUserKeyBytes = () => globalThis.crypto.getRandomValues(new Uint8Array(32))

const wrapAad = (userId, keyNo, masterNo) => enc.encode(`udk1|${userId}|${keyNo}|${masterNo}`)

/** `nonce || ciphertext || tag` as base64url, AES-256-GCM under the master, associated data udk1|user|key_no|master_no. */
export async function wrapUserKey(master, { userId, keyNo }, bytes) {
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const body = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: wrapAad(userId, keyNo, master.no) }, master.key, bytes))
  return b64u(concat(nonce, body))
}

/** The 32 raw bytes of one wrapped user key (the caller zeroes them). 503 when the master is not loaded or the key does not open. */
export async function unwrapUserKey(masters, { userId, key_no: keyNo, master_no: masterNo, wrapped }) {
  const master = masters.get(masterNo)
  if (!master) throw new DataCryptoError(503, `DRAFT_MASTER_KEY_${masterNo} is not set`)
  try {
    const data = unb64u(wrapped)
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12), additionalData: wrapAad(userId, keyNo, masterNo) }, master.key, data.slice(12)))
  } catch {
    throw new DataCryptoError(503, `User key ${keyNo} could not be opened`)
  }
}

/** The derived keys `{ keyNo, enc, mac }` of one wrapped user key. 503 when the master is not loaded or the key does not open. */
export async function openUserKey(masters, row) {
  const raw = await unwrapUserKey(masters, row)
  const derived = await deriveKeys(raw, row.key_no)
  raw.fill(0)
  return derived
}

/** HKDF-SHA-256 of the user key into the text key and the MAC key (non-extractable). */
export async function deriveKeys(raw, keyNo) {
  const base = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey'])
  const derive = (info, algorithm, usages) =>
    subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) }, base, algorithm, false, usages)
  return {
    keyNo,
    enc: await derive('x-thread draft enc v1', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']),
    mac: await derive('x-thread draft mac v1', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign'])
  }
}

/** Opens every wrapped row of one user (`user_data_keys` rows with `key_no`, `master_no`, `wrapped`): Map(key_no -> keys). */
export async function openUserKeys(masters, userId, rows) {
  const keys = new Map()
  for (const row of rows) keys.set(row.key_no, await openUserKey(masters, { ...row, userId }))
  return keys
}

// ---- Sealed values -----------------------------------------------------------------------------------------------

/** Where a value lives: `{ userId, draftId, postId, field }`; `postId` is '' for the title and the mark's id for markQuote and markNote.
 * ruleBody (a writing rule) has draftId '' and the rule's id as postId; ruleVerdict (an answer for a draft) has the rule's public id as postId.
 * markKind (a marker of one's own, #1148) has draftId '' and the marker's id as postId. */
const whereOf = ({ userId, draftId, postId = '', field }) => {
  if (!FIELDS.includes(field)) throw new Error(`Unknown draft field: ${field}`)
  return { userId, draftId, postId, field }
}

/** Each part as a 4-byte length and its UTF-8 bytes, so no choice of parts (a post id may hold `|`) gives the same bytes as another. */
const framed = (...parts) =>
  concat(
    ...parts.map((part) => {
      const bytes = enc.encode(part)
      const length = new Uint8Array(4)
      new DataView(length.buffer).setUint32(0, bytes.length)
      return concat(length, bytes)
    })
  )

/** base64url of the first 16 bytes of HMAC-SHA-256(mac key, framed(draft, post, field, plain)). Equal text, same place: equal MAC. */
export async function macOf(keys, where, plain) {
  const { draftId, postId, field } = whereOf(where)
  return b64u(new Uint8Array(await subtle.sign('HMAC', keys.mac, framed(draftId, postId, field, plain))).slice(0, 16))
}

const sealAad = ({ userId, draftId, postId, field }, keyNo) => framed('xenc1', userId, draftId, postId, field, String(keyNo))

/** `xenc1:<key_no>:<mac>:<payload>`; a fresh random nonce each time. */
export async function seal(keys, where, plain) {
  const w = whereOf(where)
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const body = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: sealAad(w, keys.keyNo) }, keys.enc, enc.encode(plain)))
  return `xenc1:${keys.keyNo}:${await macOf(keys, w, plain)}:${b64u(concat(nonce, body))}`
}

/** The plain text of a sealed value. Throws a 500 DataCryptoError (no value in the message) when it does not open. */
export async function open(keys, where, sealed) {
  const w = whereOf(where)
  const [, no, mac, payload] = String(sealed).split(':')
  try {
    if (!SEALED_RE.test(sealed) || Number(no) !== keys.keyNo) throw new Error('not for this key')
    const data = unb64u(payload)
    const plain = dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12), additionalData: sealAad(w, keys.keyNo) }, keys.enc, data.slice(12)))
    const expected = Buffer.from(await macOf(keys, w, plain))
    const given = Buffer.from(mac)
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new Error('mac differs')
    return plain
  } catch {
    throw new DataCryptoError(500, `The ${w.field} of this ${ownerOf(w.field)} could not be opened`)
  }
}

export const looksSealed = (value) => typeof value === 'string' && SEALED_RE.test(value)

/**
 * The plain text of a stored value (section 2.3 of the design note). `keys` is the owner's Map(key_no -> keys) from
 * openUserKeys. `cutover` is true once `data_key_masters.sealing_on_since` is set.
 * - not sealed-looking: returned as it is;
 * - sealed-looking and the owner has that key_no: opened (500 if it does not open);
 * - sealed-looking, no such key: plain BEFORE the cutover (an old plain value that looks sealed), 503 after it, never plain.
 */
export async function readValue(value, where, { keys, cutover }) {
  if (!looksSealed(value)) return value
  const keyNo = Number(value.split(':')[1])
  const k = keys.get(keyNo)
  if (k) return open(k, where, value)
  if (!cutover) return value
  throw new DataCryptoError(503, `The key of this ${ownerOf(where.field)} is missing`)
}

// ---- Collision scan ----------------------------------------------------------------------------------------------

/**
 * Read-only counts (never values) of stored plain values that look sealed, per place. `q(text)` resolves to `{ rows }`.
 * Run in every environment before sealing can turn on there (design note 2.3); the gate needs `total` to be 0.
 */
export async function collisionScan(q) {
  const re = SEALED_SQL_RE
  const posts = (table, col) => `select count(*)::int from ${table} t, jsonb_array_elements(case when jsonb_typeof(t.${col}) = 'array' then t.${col} else '[]'::jsonb end) p
      where p->>'text' ~ '${re}' or p->>'embeddedTweet' ~ '${re}'`
  const { rows } = await q(`select
    (select count(*)::int from drafts where title ~ '${re}') as titles,
    (${posts('drafts', 'posts')}) as posts,
    (select count(*)::int from draft_revisions where title ~ '${re}') as revision_titles,
    (select count(*)::int from draft_post_versions where body->>'text' ~ '${re}' or body->>'embeddedTweet' ~ '${re}') as post_versions`)
  const counts = rows[0]
  return { ...counts, total: counts.titles + counts.posts + counts.revision_titles + counts.post_versions }
}
