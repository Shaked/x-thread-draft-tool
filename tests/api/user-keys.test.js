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
import { keyProof } from '../../src/utils/privateKeys.js'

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

// A real P-256 key (the challenge is sealed to it) and the proof the browser would send: the challenge opened with the key.
async function realKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return { pub: { kty: 'EC', crv: 'P-256', x, y }, priv: pair.privateKey }
}
async function proofFor(priv, cookie = aliceCookie, uid = alice.id) {
  const res = await route(apiRequest('/api/keys/me/challenge', { method: 'POST', cookie }))
  expect(res.status).toBe(200)
  const { challenge, expires_in: expiresIn } = await res.json()
  expect(expiresIn).toBe(300)
  return keyProof({ privateKey: priv, challenge, userId: uid })
}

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
  it('creates once (201), then the same public key with a proof of the key replaces the wraps (200)', async () => {
    const { pub, priv } = await realKey()
    const first = await call('PUT', record({ public_key: pub }))
    expect(first.status).toBe(201)
    const created = await first.json()
    expect(created).toMatchObject({ public_key: pub, iterations: 600000 })
    expect(created.created_at).not.toBe('2000-01-01T00:00:00.000Z')
    const second = await call('PUT', record({ public_key: pub, wrapped_private: 'Q'.repeat(120), salt: 'T'.repeat(22), iterations: 700000, proof: await proofFor(priv) }))
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ wrapped_private: 'Q'.repeat(120), salt: 'T'.repeat(22), iterations: 700000, created_at: created.created_at })
    const { rows } = await db.pg.query('select count(*)::int as n, count(proof_hash)::int as pending from user_keys')
    expect(rows[0]).toEqual({ n: 1, pending: 0 }) // the proof is used up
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

describe('replacing the wraps needs proof of the key (#394, Opus review of PR 718)', () => {
  const challenge = (cookie = aliceCookie, headers = {}) => route(apiRequest('/api/keys/me/challenge', { method: 'POST', cookie, headers }))
  const junk = (pub, over = {}) => record({ public_key: pub, wrapped_private: 'J'.repeat(120), wrapped_private_recovery: 'J'.repeat(140), ...over })
  const stored = async () => (await db.pg.query('select wrapped_private from user_keys where user_id = $1', [alice.id])).rows[0].wrapped_private

  it('a session without the key cannot replace: no proof, a made-up proof, or a challenge it cannot open are 403', async () => {
    const { pub } = await realKey()
    await call('PUT', record({ public_key: pub }))
    expect((await call('PUT', junk(pub))).status).toBe(403)
    expect((await call('PUT', junk(pub, { proof: 'A'.repeat(43) }))).status).toBe(403)
    // The attacker asks for a challenge, but only the private key opens it: a guess still fails.
    expect((await challenge()).status).toBe(200)
    expect((await call('PUT', junk(pub, { proof: 'B'.repeat(43) }))).status).toBe(403)
    const other = await realKey() // a key of its own does not open a challenge sealed to the owner's key
    const { challenge: sealed } = await (await challenge()).json()
    await expect(keyProof({ privateKey: other.priv, challenge: sealed, userId: alice.id })).rejects.toMatchObject({ code: 'PROOF_FAILED' })
    expect(await stored()).toBe('P'.repeat(120))
  })

  it('a proof works once, only for its own user, and not after it expires', async () => {
    const { pub, priv } = await realKey()
    await call('PUT', record({ public_key: pub }))
    const proof = await proofFor(priv)
    expect((await call('PUT', junk(pub, { proof }))).status).toBe(200)
    expect((await call('PUT', record({ public_key: pub, proof }))).status).toBe(403) // used up
    // The challenge is bound to the user id: opened as another user, it does not open.
    const { challenge: sealed } = await (await challenge()).json()
    await expect(keyProof({ privateKey: priv, challenge: sealed, userId: bob.id })).rejects.toMatchObject({ code: 'PROOF_FAILED' })
    const late = await proofFor(priv)
    await db.pg.query(`update user_keys set proof_expires_at = now() - interval '1 second' where user_id = $1`, [alice.id])
    expect((await call('PUT', record({ public_key: pub, proof: late }))).status).toBe(403)
    expect(await stored()).toBe('J'.repeat(120))
  })

  it('two replaces with the same proof at once: one 200, one 403 (the proof is checked and cleared in one statement)', async () => {
    const { pub, priv } = await realKey()
    await call('PUT', record({ public_key: pub }))
    const proof = await proofFor(priv)
    const answers = await Promise.all([call('PUT', junk(pub, { proof })), call('PUT', record({ public_key: pub, wrapped_private: 'K'.repeat(120), proof }))])
    expect(answers.map((res) => res.status).sort()).toEqual([200, 403])
  })

  it('a newer challenge replaces the older one; a different public key is still 409', async () => {
    const { pub, priv } = await realKey()
    await call('PUT', record({ public_key: pub }))
    const first = await proofFor(priv)
    const second = await proofFor(priv)
    expect((await call('PUT', record({ public_key: pub, proof: first }))).status).toBe(403)
    const other = await realKey()
    expect((await call('PUT', record({ public_key: other.pub, proof: second }))).status).toBe(409)
    expect((await call('PUT', record({ public_key: pub, proof: second }))).status).toBe(200)
  })

  it('the challenge is for a browser session with a key: 404 without one, 403 for tokens, OAuth and view-as', async () => {
    expect((await challenge()).status).toBe(404)
    const { pub } = await realKey()
    await call('PUT', record({ public_key: pub }))
    expect((await challenge(null)).status).toBe(401)
    const { token } = await createApiToken(alice.id, { name: 't', expiresInDays: 1, via: 'web' })
    expect((await challenge(null, { authorization: `Bearer ${token}` })).status).toBe(403)
    expect((await challenge(null, { authorization: `Bearer ${await oauthBearer(alice)}` })).status).toBe(403)
    expect((await challenge(await viewingCookie())).status).toBe(403)
    // The stored row never holds the proof itself, only its SHA-256.
    const { rows } = await db.pg.query('select proof_hash from user_keys where user_id = $1', [alice.id])
    expect(rows[0].proof_hash).toBeNull()
  })
})
