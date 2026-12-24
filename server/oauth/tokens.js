import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { query, transaction } from '../db.js'
import { hashToken } from '../tokens.js'
import { SUSPENDED_MESSAGE } from '../suspension.js'
import { dataKeyColumns, dataKeysOf } from '../data-keys.js'

// OAuth tokens (plan Task 7.4). Opaque random strings; only their SHA-256 hashes are stored.
const ACCESS_PREFIX = 'xta_'
const REFRESH_PREFIX = 'xtr_'
export const SCOPE = 'drafts'
const ACCESS_TTL_SECONDS = 60 * 60
const REFRESH_TTL_DAYS = 90
const CLEANUP_BATCH = 100
// A refresh repeated within this many seconds of its rotation gets the same pair back, once (#907).
const RETRY_WINDOW_SECONDS = 60

const ACCESS_SHAPE = /^xta_[A-Za-z0-9_-]{43}$/
const REFRESH_SHAPE = /^xtr_[A-Za-z0-9_-]{43}$/

/** An OAuth error with a protocol error code, such as `invalid_grant`. */
export class OAuthError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'OAuthError'
    this.code = code
    this.status = status
  }
}

function newToken(prefix) {
  const token = `${prefix}${randomBytes(32).toString('base64url')}`
  return { token, hash: hashToken(token) }
}

/** Inserts a new access + refresh pair for `grantId` through `q` and returns the plaintext pair. */
export async function insertPair(q, grantId) {
  const access = newToken(ACCESS_PREFIX)
  const refresh = newToken(REFRESH_PREFIX)
  await q(
    `insert into oauth_tokens (token_hash, grant_id, kind, expires_at) values
       ($1, $2, 'access', now() + make_interval(secs => $3)),
       ($4, $2, 'refresh', now() + make_interval(days => $5))`,
    [access.hash, grantId, ACCESS_TTL_SECONDS, refresh.hash, REFRESH_TTL_DAYS]
  )
  return {
    access_token: access.token,
    refresh_token: refresh.token,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SECONDS,
    scope: SCOPE
  }
}

/**
 * Deletes up to 100 tokens that expired more than a day ago, and clears up to 100 sealed retry pairs whose window has passed. Best effort: it runs after
 * the caller's token change has committed, and a failure is logged, never thrown. Re-running
 * it is harmless because it only deletes rows matching the expiry condition.
 */
export async function cleanupExpired() {
  try {
    await query(
      `delete from oauth_tokens where token_hash in (
         select token_hash from oauth_tokens
          where expires_at < now() - interval '1 day' limit $1)`,
      [CLEANUP_BATCH]
    )
  } catch (err) {
    console.error('[oauth] token cleanup failed', err)
  }
  try {
    // A sealed retry pair is of no use once its window has passed (#930): clear it.
    await query(
      `update oauth_tokens set retry_pair = null where token_hash in (
         select token_hash from oauth_tokens
          where retry_pair is not null and used_at < now() - make_interval(secs => $2) limit $1)`,
      [CLEANUP_BATCH, RETRY_WINDOW_SECONDS]
    )
  } catch (err) {
    console.error('[oauth] retry pair cleanup failed', err)
  }
  try {
    await query(`delete from mcp_rate_limits where minute < now() - interval '8 days'`)
  } catch (err) {
    console.error('[mcp] rate limit cleanup failed', err)
  }
  try {
    await query(`delete from judge_calls where day < now() - interval '8 days'`)
  } catch (err) {
    console.error('[judge] limit cleanup failed', err)
  }
}

/**
 * Issues an access token (1 hour) and a rotating refresh token (90 days) for `grantId`.
 * The plaintext is returned here and nowhere else. Also deletes up to 100 tokens that
 * expired more than a day ago (best effort).
 */
export async function issuePair(grantId) {
  const pair = await insertPair(query, grantId)
  await cleanupExpired()
  return pair
}

// The key that seals a rotation's new pair: derived from the old refresh token, which the server never stores.
function retryKey(refreshToken) {
  return createHmac('sha256', refreshToken).update('xt-oauth-refresh-retry-v1').digest()
}

/** Seals the new pair so that only a caller holding `refreshToken` can open it. Bound to the old token's hash. */
function sealRetry(refreshToken, hash, pair) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', retryKey(refreshToken), iv)
  cipher.setAAD(Buffer.from(hash))
  const body = Buffer.concat([cipher.update(JSON.stringify([pair.access_token, pair.refresh_token])), cipher.final()])
  return [iv, body, cipher.getAuthTag()].map((part) => part.toString('base64url')).join('.')
}

/** Opens a sealed pair, or returns null when it was not sealed for this token. */
function openRetry(refreshToken, hash, sealed) {
  try {
    const [iv, body, tag] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'))
    const decipher = createDecipheriv('aes-256-gcm', retryKey(refreshToken), iv)
    decipher.setAAD(Buffer.from(hash))
    decipher.setAuthTag(tag)
    const [access, refresh] = JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8'))
    return { access, refresh }
  } catch {
    return null
  }
}

/**
 * A retry of a refresh whose response the client lost (#907): within RETRY_WINDOW_SECONDS of the rotation, the same
 * refresh token gets the pair from that rotation back, once. Returns null (the caller then revokes) when the window
 * passed, the pair was already handed back, the grant or client does not match, or the new pair was already used.
 */
async function replayRetry(refreshToken, hash, row, clientId, resource) {
  if (row.revoked_at || row.client_id !== clientId || row.suspended_at !== null) return null
  if (resource !== null && resource !== row.resource) return null
  // Taking the sealed pair clears it, so of two retries only one can get it.
  const { rows: taken } = await query(
    `update oauth_tokens t set retry_pair = null
       from (select token_hash, retry_pair from oauth_tokens
              where token_hash = $1 and kind = 'refresh' and retry_pair is not null
                and used_at > now() - make_interval(secs => $2)
              for update) old
      where t.token_hash = old.token_hash
      returning old.retry_pair`,
    [hash, RETRY_WINDOW_SECONDS]
  )
  if (!taken[0]) return null
  const pair = openRetry(refreshToken, hash, taken[0].retry_pair)
  if (!pair) return null
  const { rows: issued } = await query(
    `select kind, used_at, greatest(0, floor(extract(epoch from expires_at - now())))::int as left_seconds
       from oauth_tokens where token_hash = any($1) and grant_id = $2 and expires_at > now()`,
    [[hashToken(pair.access), hashToken(pair.refresh)], row.grant_id]
  )
  const access = issued.find((t) => t.kind === 'access')
  const refresh = issued.find((t) => t.kind === 'refresh')
  // The new refresh token was already used: the pair reached someone, so this reuse is not a lost response.
  if (!access || !refresh || refresh.used_at !== null) return null
  return {
    access_token: pair.access,
    refresh_token: pair.refresh,
    token_type: 'Bearer',
    expires_in: access.left_seconds,
    scope: SCOPE
  }
}

const invalidGrant = () => new OAuthError('invalid_grant', 'The refresh token is invalid, expired or already used')

async function revokeGrant(grantId) {
  await query('update oauth_grants set revoked_at = now() where id = $1 and revoked_at is null', [grantId])
}

/**
 * Exchanges a refresh token for a new pair. The old refresh token is spent.
 * Throws OAuthError('invalid_grant') when the token is unknown, expired, belongs to another
 * client or a revoked grant (none of these spend it), or was already used. Using a spent
 * refresh token revokes the whole grant (reuse detection), except one retry within
 * RETRY_WINDOW_SECONDS, which gets the pair from the first rotation back (#907).
 */
export async function rotate(refreshToken, clientId, resource = null) {
  if (typeof refreshToken !== 'string' || !REFRESH_SHAPE.test(refreshToken)) throw invalidGrant()
  const hash = hashToken(refreshToken)

  const { rows: found } = await query(
    `select t.grant_id, t.used_at, t.expires_at > now() as fresh, g.client_id, g.revoked_at, g.resource, u.suspended_at
       from oauth_tokens t join oauth_grants g on g.id = t.grant_id join users u on u.id = g.user_id
      where t.token_hash = $1 and t.kind = 'refresh'`,
    [hash]
  )
  const row = found[0]
  if (!row) throw invalidGrant()
  if (row.used_at) {
    const retried = await replayRetry(refreshToken, hash, row, clientId, resource)
    if (retried) return retried
    await revokeGrant(row.grant_id)
    throw invalidGrant()
  }
  if (!row.fresh || row.revoked_at || row.client_id !== clientId) throw invalidGrant()
  // A suspended user gets no new pair. Nothing is spent or revoked, so the token works again after unsuspending.
  if (row.suspended_at !== null) throw new OAuthError('invalid_grant', SUSPENDED_MESSAGE)
  // `resource` is optional on refresh (D-2). When sent, it must be the grant's resource.
  if (resource !== null && resource !== row.resource) {
    throw new OAuthError('invalid_target', 'The resource does not match the one the grant was issued for', 400)
  }

  // Spending the old token and issuing its replacement are one transaction: if any part
  // fails, the rollback leaves the old token unspent so the client can retry.
  // Of two concurrent rotations, only one can mark the token used.
  const pair = await transaction(async (q) => {
    const { rows: spent } = await q(
      `update oauth_tokens set used_at = now()
        where token_hash = $1 and kind = 'refresh' and used_at is null and expires_at > now()
        returning grant_id`,
      [hash]
    )
    if (!spent[0]) return null
    const issued = await insertPair(q, row.grant_id)
    await q('update oauth_tokens set retry_pair = $2 where token_hash = $1', [hash, sealRetry(refreshToken, hash, issued)])
    await q('update oauth_grants set last_used_at = now() where id = $1', [row.grant_id])
    return issued
  })
  if (!pair) {
    // Lost the race: the token was spent by a concurrent request. Reuse, so revoke.
    await revokeGrant(row.grant_id)
    throw invalidGrant()
  }

  await cleanupExpired()
  return pair
}

/**
 * Resolves an access token for `expectedResource` (the audience it was issued for).
 * Returns `{ uid, gh, login, via: 'oauth', grantId }` or null when the token is unknown,
 * a refresh token, expired, for another resource, or its grant is revoked.
 */
export async function resolveAccess(token, expectedResource) {
  if (typeof token !== 'string' || !ACCESS_SHAPE.test(token)) return null
  const { rows } = await query(
    `select g.id as grant_id, u.id as uid, u.github_id, u.login, u.suspended_at, g.resource,
            (g.resource like '%/api/mcp') as admin, c.client_name, ${dataKeyColumns('u.id')},
            exists (select 1 from user_keys k where k.user_id = u.id) as has_key
       from oauth_tokens t
       join oauth_grants g on g.id = t.grant_id
       join users u on u.id = g.user_id
       join oauth_clients c on c.client_id = g.client_id
      where t.token_hash = $1 and t.kind = 'access' and t.expires_at > now()
        and g.revoked_at is null and g.resource = $2`,
    [hashToken(token), expectedResource]
  )
  const row = rows[0]
  if (!row) return null
  return {
    uid: row.uid,
    gh: String(row.github_id),
    login: row.login,
    via: 'oauth',
    grantId: row.grant_id,
    clientName: row.client_name,
    resource: row.resource,
    suspended: row.suspended_at !== null,
    admin: row.admin === true,
    hasKey: row.has_key === true, // #394 PR B: see server/sealed-writes.js
    dataKeys: dataKeysOf(row)
  }
}
