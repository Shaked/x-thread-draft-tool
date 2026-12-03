import { HttpError, json, readJson } from '../http.js'
import { query } from '../db.js'
import { requireUser, requireSessionUser } from '../session.js'
import { createHash, randomBytes } from 'node:crypto'
import { proofInfo, sealJson } from '../../src/utils/sealedBox.js'

// The user's private-drafts key (#393). The server keeps the public key and two wraps it cannot open. It checks
// shapes and sizes only; it cannot tell whether a wrap opens, so it does not claim to. Nothing here is ever logged.
const B64U = /^[A-Za-z0-9_-]+$/
const COORD = /^[A-Za-z0-9_-]{43}$/ // a P-256 coordinate: 32 bytes
const MIN_ITERATIONS = 600_000
const MAX_ITERATIONS = 10_000_000
const MAX_WRAP = 2000

function bad(message) {
  return new HttpError(400, message)
}

function wrapField(body, name) {
  const value = body[name]
  if (typeof value !== 'string' || value.length < 40 || value.length > MAX_WRAP || !B64U.test(value)) throw bad(`${name} is not valid`)
  return value
}

/** The checked record from a PUT body. Unknown fields (and created_at) are ignored; the server keeps its own time. */
function checkedRecord(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Body must be a JSON object')
  const pk = body.public_key
  if (!pk || pk.kty !== 'EC' || pk.crv !== 'P-256' || !COORD.test(pk.x ?? '') || !COORD.test(pk.y ?? '')) throw bad('public_key is not valid')
  const salt = body.salt
  if (typeof salt !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(salt)) throw bad('salt is not valid') // 16 bytes
  const iterations = body.iterations
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw bad(`iterations must be a whole number from ${MIN_ITERATIONS} to ${MAX_ITERATIONS}`)
  }
  return {
    public_key: { kty: 'EC', crv: 'P-256', x: pk.x, y: pk.y },
    wrapped_private: wrapField(body, 'wrapped_private'),
    wrapped_private_recovery: wrapField(body, 'wrapped_private_recovery'),
    salt,
    iterations
  }
}

const COLUMNS = 'public_key, wrapped_private, wrapped_private_recovery, salt, iterations, created_at'

/** GET /api/keys/me: browser session or personal API token. OAuth (AI app) and view-as callers get 403. */
async function getKeys({ request }) {
  const user = await requireUser(request)
  if (user.viewAs) throw new HttpError(403, 'Viewing as cannot open keys.')
  if (user.via !== 'session' && user.via !== 'token') throw new HttpError(403, 'Keys need a browser session or a personal API token, not an OAuth grant')
  const { rows } = await query(`select ${COLUMNS} from user_keys where user_id = $1`, [user.uid])
  if (rows.length === 0) throw new HttpError(404, 'No key yet')
  return json(rows[0])
}

const PROOF_SECONDS = 300
const hashOf = (proof) => createHash('sha256').update(proof).digest('hex')

/**
 * POST /api/keys/me/challenge (#394): browser session only. A random proof sealed to the stored public key
 * (src/utils/sealedBox.js, place `xt-keyproof|<user id>`); only the private key opens it. The server keeps its SHA-256 for
 * 5 minutes. A new challenge replaces the last one. This is what stops a stolen session from replacing the wraps: see PUT.
 */
async function keyChallenge({ request }) {
  const user = await requireSessionUser(request)
  const { rows } = await query('select public_key from user_keys where user_id = $1', [user.uid])
  if (rows.length === 0) throw new HttpError(404, 'No key yet')
  const proof = randomBytes(32).toString('base64url')
  let challenge
  try {
    challenge = await sealJson(rows[0].public_key, proofInfo(user.uid), { proof })
  } catch {
    throw new HttpError(409, 'The public key on our server is not a valid key. Nothing was changed.')
  }
  await query(
    `update user_keys set proof_hash = $2, proof_expires_at = now() + make_interval(secs => $3) where user_id = $1`,
    [user.uid, hashOf(proof), PROOF_SECONDS]
  )
  return json({ challenge, expires_in: PROOF_SECONDS })
}

/**
 * PUT /api/keys/me: browser session only. Creates the record once (201). After that it replaces the wraps, the salt and the
 * iterations only when the public key is the stored one and `proof` is the opened challenge (200); the proof works once.
 * Another public key is 409; no proof, a wrong or an expired one is 403. So a session alone, without the key, cannot put
 * junk wraps in place of the owner's (Opus review of PR 718). One statement each, so two requests at once cannot both create.
 */
async function putKeys({ request }) {
  const user = await requireSessionUser(request)
  const body = await readJson(request, 10_000)
  const record = checkedRecord(body)
  const proof = typeof body.proof === 'string' && /^[A-Za-z0-9_-]{43}$/.test(body.proof) ? body.proof : null
  const values = [user.uid, JSON.stringify(record.public_key), record.wrapped_private, record.wrapped_private_recovery, record.salt, record.iterations]
  const created = await query(
    `insert into user_keys (user_id, public_key, wrapped_private, wrapped_private_recovery, salt, iterations)
     values ($1, $2::jsonb, $3, $4, $5, $6)
     on conflict (user_id) do nothing returning ${COLUMNS}`,
    values
  )
  if (created.rows.length > 0) return json(created.rows[0], 201)
  const replaced = await query(
    `update user_keys set wrapped_private = $2, wrapped_private_recovery = $3, salt = $4, iterations = $5, updated_at = now(),
            proof_hash = null, proof_expires_at = null
     where user_id = $1 and public_key->>'x' = $6 and public_key->>'y' = $7
       and proof_hash = $8 and proof_expires_at > now() returning ${COLUMNS}`,
    [user.uid, record.wrapped_private, record.wrapped_private_recovery, record.salt, record.iterations, record.public_key.x, record.public_key.y,
      proof === null ? null : hashOf(proof)]
  )
  if (replaced.rows.length > 0) return json(replaced.rows[0])
  const { rows } = await query(`select public_key->>'x' = $2 and public_key->>'y' = $3 as same from user_keys where user_id = $1`,
    [user.uid, record.public_key.x, record.public_key.y])
  if (rows[0]?.same) throw new HttpError(403, 'Unlock your key in this browser first: the change needs proof that you can open it. Nothing was changed.')
  throw new HttpError(409, 'A key already exists for this account and it is a different key. Nothing was changed.')
}

export const keyRoutes = [
  { method: 'GET', path: '/keys/me', handler: getKeys },
  { method: 'PUT', path: '/keys/me', handler: putKeys },
  { method: 'POST', path: '/keys/me/challenge', handler: keyChallenge }
]
