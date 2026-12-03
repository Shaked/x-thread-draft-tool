// @vitest-environment node
// #393 (E273 task H15, PR 2): GET and PUT /keys/me. Fake data only: the wraps are filler strings, because the server
// checks shapes and sizes and cannot open them.
import { decodeJwt } from 'jose'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { route } from '../../server/router.js'
import { sealViewAs } from '../../server/admin/view-as.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { createApiToken } from '../../server/tokens.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const coord = (c) => c.repeat(43)
const record = (over = {}) => ({
  public_key: { kty: 'EC', crv: 'P-256', x: coord('A'), y: coord('B') },
  wrapped_private: 'P'.repeat(120),
  wrapped_private_recovery: 'R'.repeat(140),
  salt: 'S'.repeat(22),
  iterations: 600000,
  created_at: '2000-01-01T00:00:00.000Z', // ignored: the server keeps its own time
  ...over
})

let db
let alice
let bob
let aliceCookie
let bobCookie
const call = (method, body, cookie = aliceCookie, headers = {}) => route(apiRequest('/api/keys/me', { method, body, cookie, headers }))

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  bob = await db.insertUser({ github_id: 2, login: 'bob' })
  aliceCookie = await db.cookieFor(alice)
  bobCookie = await db.cookieFor(bob)
})

describe('PUT /keys/me', () => {
  it('creates once (201), then the same public key replaces the wraps (200)', async () => {
    const first = await call('PUT', record())
    expect(first.status).toBe(201)
    const created = await first.json()
    expect(created).toMatchObject({ public_key: record().public_key, iterations: 600000 })
    expect(created.created_at).not.toBe('2000-01-01T00:00:00.000Z')
    const second = await call('PUT', record({ wrapped_private: 'Q'.repeat(120), salt: 'T'.repeat(22), iterations: 700000 }))
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ wrapped_private: 'Q'.repeat(120), salt: 'T'.repeat(22), iterations: 700000, created_at: created.created_at })
    const { rows } = await db.pg.query('select count(*)::int as n from user_keys')
    expect(rows[0].n).toBe(1)
  })

  it('refuses a different public key with 409 and changes nothing', async () => {
    await call('PUT', record())
    const res = await call('PUT', record({ public_key: { kty: 'EC', crv: 'P-256', x: coord('C'), y: coord('B') }, wrapped_private: 'Z'.repeat(120) }))
    expect(res.status).toBe(409)
    const stored = await (await call('GET')).json()
    expect(stored.wrapped_private).toBe('P'.repeat(120))
    expect(stored.public_key.x).toBe(coord('A'))
  })

  it('answers 400 for a bad size, shape or iteration count', async () => {
    const bad = [
      record({ iterations: 599999 }),
      record({ iterations: 10000001 }),
      record({ iterations: 600000.5 }),
      record({ iterations: '600000' }),
      record({ wrapped_private: 'P'.repeat(2001) }),
      record({ wrapped_private: 'short' }),
      record({ wrapped_private_recovery: 'not base64 !'.repeat(10) }),
      record({ salt: 'S'.repeat(21) }),
      record({ public_key: { kty: 'EC', crv: 'P-384', x: coord('A'), y: coord('B') } }),
      record({ public_key: { kty: 'EC', crv: 'P-256', x: 'A', y: coord('B') } }),
      record({ public_key: null }),
      []
    ]
    for (const body of bad) expect((await call('PUT', body)).status, JSON.stringify(body).slice(0, 60)).toBe(400)
    expect((await call('PUT', 'x'.repeat(10001), aliceCookie, { 'content-type': 'application/json' })).status).toBe(413) // the body cap (readJson)
    expect((await db.pg.query('select count(*)::int as n from user_keys')).rows[0].n).toBe(0)
  })

  it('needs a browser session: no sign-in 401, a personal token 403, an OAuth grant 403, view-as 403', async () => {
    expect((await call('PUT', record(), null)).status).toBe(401)
    const { token } = await createApiToken(alice.id, { name: 't', expiresInDays: 1, via: 'web' })
    expect((await call('PUT', record(), null, { authorization: `Bearer ${token}` })).status).toBe(403)
    expect((await call('PUT', record(), null, { authorization: `Bearer ${await oauthBearer(alice)}` })).status).toBe(403)
    expect((await call('PUT', record(), await viewingCookie())).status).toBe(403)
    expect((await db.pg.query('select count(*)::int as n from user_keys')).rows[0].n).toBe(0)
  })
})

describe('GET /keys/me', () => {
  it('404 without a record; the owner reads it with a session or a personal token', async () => {
    expect((await call('GET')).status).toBe(404)
    await call('PUT', record())
    const own = await call('GET')
    expect(own.status).toBe(200)
    expect(Object.keys(await own.json()).sort()).toEqual(['created_at', 'iterations', 'public_key', 'salt', 'wrapped_private', 'wrapped_private_recovery'])
    const { token } = await createApiToken(alice.id, { name: 't', expiresInDays: 1, via: 'web' })
    expect((await call('GET', undefined, null, { authorization: `Bearer ${token}` })).status).toBe(200)
  })

  it('another user gets 404, never the record', async () => {
    await call('PUT', record())
    const res = await call('GET', undefined, bobCookie)
    expect(res.status).toBe(404)
    expect(await res.text()).not.toContain('PPPP')
  })

  it('an OAuth grant and a view-as caller get 403', async () => {
    await call('PUT', record())
    const oauth = await call('GET', undefined, null, { authorization: `Bearer ${await oauthBearer(alice)}` })
    expect(oauth.status).toBe(403)
    const viewing = await call('GET', undefined, await viewingCookie())
    expect(viewing.status).toBe(403)
    const text = await viewing.text()
    expect(text).toContain('Viewing as cannot open keys.')
    expect(text).not.toContain('PPPP')
  })
})

describe('user_keys table', () => {
  it('goes with the user', async () => {
    await call('PUT', record())
    await db.pg.query('delete from users where id = $1', [alice.id])
    expect((await db.pg.query('select count(*)::int as n from user_keys')).rows[0].n).toBe(0)
  })
})

async function oauthBearer(user) {
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name, redirect_uris) values ('xtc_keys_test', 'registered', 'Keys test', '{}') on conflict do nothing")
  const { rows } = await db.pg.query(
    'insert into oauth_grants (user_id, client_id, scope, resource) values ($1, $2, $3, $4) returning id',
    [user.id, 'xtc_keys_test', 'drafts', `${APP_URL}/api`]
  )
  return (await issuePair(rows[0].id)).access_token
}

async function viewingCookie() {
  const admin = await db.insertUser({ github_id: 960015, login: 'shaked' })
  const adminCookie = await db.cookieFor(admin)
  const claim = await sealViewAs({
    adminUid: admin.id,
    adminJti: decodeJwt(adminCookie.split('=')[1]).jti,
    targetUid: alice.id,
    targetGh: alice.github_id,
    targetLogin: alice.login,
    reason: 'test',
    vid: 'v1'
  })
  return `${adminCookie}; xt_view_as=${claim}`
}
