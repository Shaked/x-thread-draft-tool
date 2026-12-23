// @vitest-environment node
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({ putBlob: vi.fn(), deleteBlobUrls: vi.fn(async () => {}) }))

import { route } from '../../server/router.js'
import { createApiToken, findUserByToken, hashToken } from '../../server/tokens.js'
import { MIGRATIONS_DIR } from '../../scripts/migrate.mjs'
import { issuePair } from '../../server/oauth/tokens.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

let db
let alice
let aliceCookie

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  aliceCookie = await db.cookieFor(alice)
})

afterEach(() => {
  vi.clearAllMocks()
})

const bearer = (token) => ({ authorization: `Bearer ${token}` })

async function newToken(name = 'agent') {
  return createApiToken(alice.id, { name })
}

describe('creating tokens', () => {
  it('a browser session creates a token; the plaintext is returned once and stored only as a hash', async () => {
    const res = await route(
      apiRequest('/api/tokens', { method: 'POST', cookie: aliceCookie, body: { name: 'laptop', expires_in_days: 7 } })
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.token).toMatch(/^xt_[A-Za-z0-9_-]{40,}$/)
    expect(body.prefix).toBe(body.token.slice(0, 10))

    const { rows } = await db.pg.query('select token_hash, token_prefix from api_tokens where id = $1', [body.id])
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(rows[0].token_hash).not.toContain(body.token)
  })

  it('a bearer token cannot create tokens (403)', async () => {
    const { token } = await newToken()
    const res = await route(apiRequest('/api/tokens', { method: 'POST', headers: bearer(token), body: { name: 'x' } }))
    expect(res.status).toBe(403)
  })

  it('rejects an empty name and an out-of-range expiry', async () => {
    const noName = await route(apiRequest('/api/tokens', { method: 'POST', cookie: aliceCookie, body: { name: '  ' } }))
    expect(noName.status).toBe(400)
    const tooLong = await route(
      apiRequest('/api/tokens', { method: 'POST', cookie: aliceCookie, body: { name: 'x', expires_in_days: 366 } })
    )
    expect(tooLong.status).toBe(400)
  })

  it('refuses the 21st active token with 409', async () => {
    for (let i = 0; i < 20; i++) await newToken(`t${i}`)
    const res = await route(apiRequest('/api/tokens', { method: 'POST', cookie: aliceCookie, body: { name: 'extra' } }))
    expect(res.status).toBe(409)
    const { error } = await res.json()
    expect(error).toContain('20 active API tokens')
    expect(error).toContain('Revoke one')
  })

  it('two parallel creates at 19 active tokens leave 20; the loser gets 409', async () => {
    for (let i = 0; i < 19; i++) await newToken(`t${i}`)
    const create = (name) => route(apiRequest('/api/tokens', { method: 'POST', cookie: aliceCookie, body: { name } }))
    const statuses = (await Promise.all([create('a'), create('b')])).map((r) => r.status).sort()
    expect(statuses).toEqual([201, 409])
    const { rows } = await db.pg.query('select count(*)::int as n from api_tokens where user_id = $1', [alice.id])
    expect(rows[0].n).toBe(20)
  })
})

describe('listing and revoking', () => {
  it('lists tokens without the hash', async () => {
    await newToken()
    const res = await route(apiRequest('/api/tokens', { cookie: aliceCookie }))
    const { tokens } = await res.json()
    expect(tokens).toHaveLength(1)
    expect(JSON.stringify(tokens)).not.toMatch(/token_hash|[0-9a-f]{64}/)
  })

  it('a revoked token gets 401 afterwards', async () => {
    const { token, id } = await newToken()
    const ok = await route(apiRequest('/api/auth/me', { headers: bearer(token) }))
    expect((await ok.json()).auth).toBe('token')

    const revoke = await route(apiRequest(`/api/tokens/${id}`, { method: 'DELETE', cookie: aliceCookie }))
    expect(revoke.status).toBe(200)
    const after = await route(apiRequest('/api/drafts?published=false', { headers: bearer(token) }))
    expect(after.status).toBe(401)
  })

  it('cannot revoke another user token (404)', async () => {
    const bob = await db.insertUser({ github_id: 2, login: 'bob' })
    const { id } = await createApiToken(bob.id, { name: 'bobs' })
    const res = await route(apiRequest(`/api/tokens/${id}`, { method: 'DELETE', cookie: aliceCookie }))
    expect(res.status).toBe(404)
  })

  it('an expired token gets 401', async () => {
    const { token, id } = await newToken()
    await db.pg.query("update api_tokens set expires_at = now() - interval '1 day' where id = $1", [id])
    const res = await route(apiRequest('/api/auth/me', { headers: bearer(token) }))
    expect(res.status).toBe(401)
  })
})

describe('OAuth access tokens cannot manage personal tokens', () => {
  const API = 'https://app.test/api'

  async function oauthAccessToken() {
    await db.pg.query(
      "insert into oauth_clients (client_id, kind, client_name) values ('xtc_test_client', 'registered', 'Test') on conflict do nothing"
    )
    const { rows } = await db.pg.query(
      "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_test_client', 'drafts', $2) returning id",
      [alice.id, API]
    )
    return (await issuePair(rows[0].id)).access_token
  }

  it('GET /api/tokens gets 403 for an OAuth access token', async () => {
    await newToken()
    const access = await oauthAccessToken()
    const res = await route(apiRequest('/api/tokens', { headers: bearer(access) }))
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/OAuth grant/)
  })

  it('DELETE /api/tokens/:id gets 403 for an OAuth access token and the token is not revoked', async () => {
    const { token, id } = await newToken()
    const access = await oauthAccessToken()
    const res = await route(apiRequest(`/api/tokens/${id}`, { method: 'DELETE', headers: bearer(access) }))
    expect(res.status).toBe(403)
    const { rows } = await db.pg.query('select revoked_at from api_tokens where id = $1', [id])
    expect(rows[0].revoked_at).toBeNull()
    const still = await route(apiRequest('/api/auth/me', { headers: bearer(token) }))
    expect(still.status).toBe(200)
  })

  it('a browser session still lists and revokes tokens', async () => {
    const { id } = await newToken()
    const list = await route(apiRequest('/api/tokens', { cookie: aliceCookie }))
    expect(list.status).toBe(200)
    expect((await list.json()).tokens).toHaveLength(1)
    const revoke = await route(apiRequest(`/api/tokens/${id}`, { method: 'DELETE', cookie: aliceCookie }))
    expect(revoke.status).toBe(200)
  })

  it('a hand-made xt_ token still lists its owner tokens', async () => {
    const { token } = await newToken()
    const res = await route(apiRequest('/api/tokens', { headers: bearer(token) }))
    expect(res.status).toBe(200)
  })
})

describe('7-day cap on hand-made tokens (plan D4)', () => {
  it('defaults to 7 days', async () => {
    const created = await createApiToken(alice.id, { name: 'default' })
    const { rows } = await db.pg.query(
      'select extract(epoch from (expires_at - now())) as secs from api_tokens where id = $1',
      [created.id]
    )
    expect(Number(rows[0].secs)).toBeGreaterThan(7 * 86400 - 120)
    expect(Number(rows[0].secs)).toBeLessThanOrEqual(7 * 86400)
  })

  it('accepts 1 and 7 days', async () => {
    for (const days of [1, 7]) {
      const res = await route(
        apiRequest('/api/tokens', { method: 'POST', cookie: aliceCookie, body: { name: `d${days}`, expires_in_days: days } })
      )
      expect(res.status).toBe(201)
    }
  })

  it('refuses 8 days with 400', async () => {
    const res = await route(
      apiRequest('/api/tokens', { method: 'POST', cookie: aliceCookie, body: { name: 'x', expires_in_days: 8 } })
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/from 1 to 7/)
    await expect(createApiToken(alice.id, { name: 'x', expiresInDays: 8 })).rejects.toMatchObject({ status: 400 })
  })

  it('refuses 0 days', async () => {
    await expect(createApiToken(alice.id, { name: 'x', expiresInDays: 0 })).rejects.toMatchObject({ status: 400 })
  })
})

describe('existing hand-made tokens are capped at 7 days from creation (Task 7.9)', () => {
  const CAP_MIGRATION = path.join(MIGRATIONS_DIR, '006_token_cap.sql')

  // A token as it existed before the cap: created `createdAgo` ago (an interval, e.g. '8 days'),
  // with an expiry `expiresInDays` from now.
  async function legacyToken(createdAgo, expiresInDays) {
    const { token, id } = await newToken('legacy')
    await db.pg.query(
      "update api_tokens set created_at = now() - $2::interval, expires_at = now() + make_interval(days => $3) where id = $1",
      [id, createdAgo, expiresInDays]
    )
    return { token, id }
  }

  it('refuses a token older than 7 days with a 401 that says it expired and names the device and OAuth flows', async () => {
    const { token } = await legacyToken('8 days', 300)
    const res = await route(apiRequest('/api/auth/me', { headers: bearer(token) }))
    expect(res.status).toBe(401)
    const { error } = await res.json()
    expect(error).toMatch(/expired/)
    expect(error).toMatch(/7 days/)
    expect(error).toMatch(/device flow/)
    expect(error).toMatch(/OAuth/)
  })

  it('refuses the old token even before the migration has capped its stored expiry', async () => {
    const { token } = await legacyToken('7 days 1 hour', 300)
    const res = await route(apiRequest('/api/drafts?published=false', { headers: bearer(token) }))
    expect(res.status).toBe(401)
  })

  it('a fresh token works and the browser session is unchanged', async () => {
    const { token } = await newToken('fresh')
    const bearerRes = await route(apiRequest('/api/auth/me', { headers: bearer(token) }))
    expect(bearerRes.status).toBe(200)
    expect((await bearerRes.json()).auth).toBe('token')

    const cookieRes = await route(apiRequest('/api/auth/me', { cookie: aliceCookie }))
    expect(cookieRes.status).toBe(200)
    expect((await cookieRes.json()).auth).toBe('session')
  })

  it('an unknown token keeps the generic 401 message', async () => {
    const res = await route(apiRequest('/api/auth/me', { headers: bearer('xt_' + 'b'.repeat(43)) }))
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe('Invalid or expired API token')
  })

  it('the migration caps a token at 7 days from creation, is idempotent, and keeps a fresh token working', async () => {
    const legacy = await legacyToken('2 days', 365)
    const sql = await readFile(CAP_MIGRATION, 'utf8')
    await db.pg.exec(sql)

    const expiry = async () =>
      Number(
        (
          await db.pg.query(
            'select extract(epoch from (expires_at - created_at)) as secs from api_tokens where token_hash = $1',
            [hashToken(legacy.token)]
          )
        ).rows[0].secs
      )
    expect(await expiry()).toBe(7 * 86400)

    await db.pg.exec(sql)
    expect(await expiry()).toBe(7 * 86400)

    const res = await route(apiRequest('/api/auth/me', { headers: bearer(legacy.token) }))
    expect(res.status).toBe(200)
  })

  it('the migration saves the old expiry in api_token_cap_backup; a second run adds no rows and changes nothing', async () => {
    const long = await legacyToken('2 days', 365)
    const forever = await newToken('forever')
    await db.pg.query('update api_tokens set expires_at = null where id = $1', [forever.id])
    const sql = await readFile(CAP_MIGRATION, 'utf8')
    await db.pg.exec(sql)

    const backup = async () =>
      (await db.pg.query('select token_id, expires_at, capped_at from api_token_cap_backup order by token_id')).rows
    const first = await backup()
    const byId = Object.fromEntries(first.map((r) => [r.token_id, r]))
    expect(first).toHaveLength(2)
    expect(byId[forever.id].expires_at).toBeNull()
    const days = (new Date(byId[long.id].expires_at) - Date.now()) / 86400000
    expect(days).toBeGreaterThan(363)
    expect(days).toBeLessThan(366)

    await db.pg.exec(sql)
    expect(await backup()).toEqual(first)
  })

  it('O10 contract: after the migration the token list (cookie) has no active token valid longer than 7 days', async () => {
    await legacyToken('1 day', 365)
    await legacyToken('30 days', 365)
    const forever = await newToken('forever')
    await db.pg.query('update api_tokens set expires_at = null where id = $1', [forever.id])
    await db.pg.exec(await readFile(CAP_MIGRATION, 'utf8'))

    const res = await route(apiRequest('/api/tokens', { cookie: aliceCookie }))
    expect(res.status).toBe(200)
    const { tokens } = await res.json()
    expect(tokens.length).toBeGreaterThanOrEqual(3)
    for (const t of tokens.filter((x) => !x.revoked_at)) {
      expect(t.expires_at).not.toBeNull()
      expect(new Date(t.expires_at) - new Date(t.created_at)).toBeLessThanOrEqual(7 * 86400000)
    }
  })

  it('the migration caps a token with no expiry (null expires_at)', async () => {
    const { id } = await newToken('forever')
    await db.pg.query('update api_tokens set expires_at = null where id = $1', [id])
    await db.pg.exec(await readFile(CAP_MIGRATION, 'utf8'))
    const { rows } = await db.pg.query('select extract(epoch from (expires_at - created_at)) as secs from api_tokens where id = $1', [id])
    expect(Number(rows[0].secs)).toBe(7 * 86400)
  })

  it('the migration leaves revoked tokens and already-shorter expiries alone', async () => {
    const shorter = await newToken('short')
    await db.pg.query("update api_tokens set expires_at = now() + interval '1 day' where id = $1", [shorter.id])
    const revoked = await legacyToken('1 day', 300)
    await db.pg.query('update api_tokens set revoked_at = now() where token_hash = $1', [hashToken(revoked.token)])

    await db.pg.exec(await readFile(CAP_MIGRATION, 'utf8'))

    const { rows } = await db.pg.query(
      'select extract(epoch from (expires_at - now())) as secs from api_tokens where id = $1',
      [shorter.id]
    )
    expect(Number(rows[0].secs)).toBeLessThan(2 * 86400)
    const { rows: revokedRows } = await db.pg.query(
      'select expires_at > now() + interval \'100 days\' as still_long from api_tokens where token_hash = $1',
      [hashToken(revoked.token)]
    )
    expect(revokedRows[0].still_long).toBe(true)
  })
})

describe('authentication precedence and CSRF', () => {
  it('an invalid bearer never falls back to a valid cookie', async () => {
    const res = await route(
      apiRequest('/api/drafts?published=false', { cookie: aliceCookie, headers: bearer('xt_' + 'a'.repeat(40)) })
    )
    expect(res.status).toBe(401)
  })

  it('a bearer request with a foreign Origin is still allowed', async () => {
    const { token } = await newToken()
    const res = await route(
      apiRequest('/api/drafts', {
        method: 'POST',
        headers: bearer(token),
        origin: 'https://evil.example',
        body: { title: 'from agent', posts: [] }
      })
    )
    expect(res.status).toBe(201)
  })

  it('a cookie request with a foreign Origin is refused (403)', async () => {
    const res = await route(
      apiRequest('/api/drafts', { method: 'POST', cookie: aliceCookie, origin: 'https://evil.example', body: { title: 'x', posts: [] } })
    )
    expect(res.status).toBe(403)
  })
})

describe('token lookup and last_used_at (plan P5)', () => {
  // The text form keeps microseconds, so two reads compare exactly.
  const lastUsed = async (id) =>
    (await db.pg.query('select last_used_at::text as t from api_tokens where id = $1', [id])).rows[0].t

  it('returns the same owner object as before the one-statement lookup', async () => {
    const { token, id } = await newToken()
    expect(await findUserByToken(token)).toEqual({
      uid: alice.id,
      gh: '1',
      login: 'alice',
      tokenId: id,
      via: 'token',
      suspended: false,
      hasKey: false, // #394 PR B: loaded by the same statement
      dataKeys: { active: null, cutover: false }
    })
    // With a private-drafts key record the same statement says so (no extra query).
    await db.pg.query("insert into user_keys (user_id, public_key, wrapped_private, wrapped_private_recovery, salt, iterations) values ($1, '{}'::jsonb, $2, $2, $3, 600000)", [alice.id, 'W'.repeat(60), 'S'.repeat(22)])
    expect((await findUserByToken(token)).hasKey).toBe(true)
  })

  it('refuses a token whose user was deleted (the cascade removes the token row)', async () => {
    const { token } = await newToken()
    await db.pg.query('delete from users where id = $1', [alice.id])
    expect(await findUserByToken(token)).toBeNull()
    const res = await route(apiRequest('/api/auth/me', { headers: bearer(token) }))
    expect(res.status).toBe(401)
  })

  it('a second use within 5 minutes does not move last_used_at', async () => {
    const { token, id } = await newToken()
    await findUserByToken(token)
    const first = await lastUsed(id)
    expect(first).not.toBeNull()
    expect(await findUserByToken(token)).not.toBeNull()
    expect(await lastUsed(id)).toBe(first)
  })

  it('a use after 5 minutes moves last_used_at to now', async () => {
    const { token, id } = await newToken()
    await db.pg.query("update api_tokens set last_used_at = now() - interval '6 minutes' where id = $1", [id])
    const stale = await lastUsed(id)
    expect(await findUserByToken(token)).not.toBeNull()
    expect(await lastUsed(id)).not.toBe(stale)
    const { rows } = await db.pg.query(
      "select last_used_at > now() - interval '1 minute' as recent from api_tokens where id = $1",
      [id]
    )
    expect(rows[0].recent).toBe(true)
  })
})
