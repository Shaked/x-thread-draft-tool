// @vitest-environment node
// Sign in with X and the email link between an X account and a GitHub account (#830). X and GitHub are mocked: no real calls.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { decodeJwt } from 'jose'
import { route } from '../../server/router.js'
import { hashEmail } from '../../server/account-link.js'
import { SUSPEND_SQL } from '../../server/admin/queries.js'
import { protectedGithubIds } from '../../server/admin/identity.js'
import { apiRequest, setupTestDb } from './helpers/db.js'
import { setQueryImpl } from '../../server/db.js'

let db

const EMAIL = 'Person@Example.com'
const HASH = createHash('sha256').update('person@example.com').digest('hex')

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  await db.pg.exec('delete from admin_audit')
  process.env.X_CLIENT_ID = 'x-client-id'
  process.env.X_CLIENT_SECRET = 'x-client-secret'
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.X_CLIENT_ID
  delete process.env.X_CLIENT_SECRET
})

/** Mocks X and GitHub. `xUser` is the `data` of GET /2/users/me; `emails` is GitHub's GET /user/emails list (or a status). */
function mockProviders({ xUser = { id: '777', username: 'xperson', name: 'X Person' }, github = { id: 4242, login: 'octo', name: 'Octo', avatar_url: null }, emails = [] } = {}) {
  globalThis.fetch.mockImplementation(async (input, init) => {
    const url = String(input)
    if (url === 'https://api.x.com/2/oauth2/token') return Response.json({ access_token: 'x-access-token', token_type: 'bearer' })
    if (url.startsWith('https://api.x.com/2/users/me?')) return Response.json({ data: xUser })
    if (url === 'https://github.com/login/oauth/access_token') return Response.json({ access_token: 'gho_token' })
    if (url === 'https://api.github.com/user') return Response.json(github)
    if (url === 'https://api.github.com/user/emails') return typeof emails === 'number' ? new Response('no', { status: emails }) : Response.json(emails)
    throw new Error(`unexpected fetch ${url} ${init?.method ?? 'GET'}`)
  })
}

const xCallback = (state = 'st', verifier = 'the-verifier', extra = '') =>
  route(apiRequest(`/api/auth/x/callback?code=c&state=${state}`, { cookie: `xt_x_state=st; xt_x_pkce=${verifier}${extra}` }))
const githubCallback = (extra = '') => route(apiRequest('/api/auth/callback?code=c&state=s', { cookie: `xt_oauth_state=s${extra}` }))

async function insert({ github_id = null, x_id = null, login = 'alice', github_email_hash = null, x_email_hash = null, suspended = false }) {
  const { rows } = await db.pg.query(
    `insert into users (github_id, x_id, login, github_email_hash, x_email_hash, suspended_at)
     values ($1, $2, $3, $4, $5, case when $6 then now() else null end) returning *`,
    [github_id, x_id, login, github_email_hash, x_email_hash, suspended]
  )
  return rows[0]
}

const users = async () => (await db.pg.query('select id, github_id, x_id, login, github_email_hash, x_email_hash from users order by created_at, login')).rows
const audits = async () => (await db.pg.query('select * from admin_audit')).rows
const sessionOf = (res) => {
  const value = res.headers.getSetCookie().find((c) => c.startsWith('xt_session='))
  return value ? decodeJwt(decodeURIComponent(value.split(';')[0].slice('xt_session='.length))) : null
}

describe('without the X keys', () => {
  it('both X routes answer 404 and the providers answer says no X', async () => {
    delete process.env.X_CLIENT_SECRET
    expect((await route(apiRequest('/api/auth/x/login'))).status).toBe(404)
    expect((await xCallback()).status).toBe(404)
    expect(await (await route(apiRequest('/api/auth/providers'))).json()).toEqual({ github: true, x: false })
    delete process.env.X_CLIENT_ID
    process.env.X_CLIENT_SECRET = 'only-the-secret'
    expect((await route(apiRequest('/api/auth/x/login'))).status).toBe(404)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('the providers answer says X when both keys are set', async () => {
    expect(await (await route(apiRequest('/api/auth/providers'))).json()).toEqual({ github: true, x: true })
  })
})

describe('GET /api/auth/x/login', () => {
  it('redirects to X with PKCE S256, the smallest scopes, and two 10-minute HttpOnly Secure cookies', async () => {
    const res = await route(apiRequest('/api/auth/x/login'))
    expect(res.status).toBe(302)
    const location = new URL(res.headers.get('location'))
    expect(location.origin + location.pathname).toBe('https://x.com/i/oauth2/authorize')
    expect(location.searchParams.get('response_type')).toBe('code')
    expect(location.searchParams.get('client_id')).toBe('x-client-id')
    expect(location.searchParams.get('redirect_uri')).toBe('https://app.test/api/auth/x/callback')
    expect(location.searchParams.get('scope')).toBe('tweet.read users.read users.email')
    expect(location.searchParams.get('code_challenge_method')).toBe('S256')
    const cookies = res.headers.getSetCookie()
    const value = (name) => decodeURIComponent(cookies.find((c) => c.startsWith(`${name}=`)).split(';')[0].slice(name.length + 1))
    expect(value('xt_x_state')).toBe(location.searchParams.get('state'))
    const verifier = value('xt_x_pkce')
    expect(verifier.length).toBeGreaterThanOrEqual(43)
    expect(location.searchParams.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'))
    for (const name of ['xt_x_state', 'xt_x_pkce']) {
      const c = cookies.find((x) => x.startsWith(`${name}=`))
      expect(c).toContain('HttpOnly')
      expect(c).toContain('Secure')
      expect(c).toContain('Max-Age=600')
    }
    expect(res.headers.get('location')).not.toContain('x-client-secret')
  })

  it('sends another host to the canonical origin first, with no cookie', async () => {
    const res = await route(apiRequest('/api/auth/x/login?popup=1', { headers: { 'x-forwarded-host': 'preview-abc.vercel.app' } }))
    expect(res.headers.get('location')).toBe('https://app.test/api/auth/x/login?popup=1')
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('keeps the GitHub return_to and pop-up rules', async () => {
    const good = await route(apiRequest(`/api/auth/x/login?popup=1&return_to=${encodeURIComponent('/api/oauth/authorize?client_id=a')}`))
    expect(good.headers.getSetCookie().some((c) => c.startsWith('xt_oauth_return='))).toBe(true)
    expect(good.headers.getSetCookie().some((c) => c.startsWith('xt_oauth_popup=1'))).toBe(true)
    const bad = await route(apiRequest(`/api/auth/x/login?return_to=${encodeURIComponent('https://evil.example')}`))
    expect(bad.headers.getSetCookie().some((c) => c.startsWith('xt_oauth_return='))).toBe(false)
    expect(bad.headers.getSetCookie().some((c) => c.startsWith('xt_oauth_popup=;'))).toBe(true)
  })
})

describe('GET /api/auth/x/callback: state and PKCE', () => {
  it('refuses a state that does not match the cookie, a missing state cookie and a missing verifier, before any call to X', async () => {
    mockProviders()
    const failed = (res) => {
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toMatch(/\/\?signin_error=1$/)
      const set = res.headers.getSetCookie()
      for (const name of ['xt_x_state', 'xt_x_pkce', 'xt_oauth_state']) expect(set.some((c) => c.startsWith(`${name}=;`))).toBe(true)
    }
    failed(await xCallback('other'))
    failed(await route(apiRequest('/api/auth/x/callback?code=c&state=st', { cookie: 'xt_x_pkce=v' })))
    failed(await route(apiRequest('/api/auth/x/callback?code=c&state=st', { cookie: 'xt_x_state=st' })))
    failed(await route(apiRequest('/api/auth/x/callback?state=st', { cookie: 'xt_x_state=st; xt_x_pkce=v' })))
    failed(await route(apiRequest('/api/auth/x/callback?error=access_denied&state=st', { cookie: 'xt_x_state=st; xt_x_pkce=v' })))
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(await users()).toEqual([])
  })

  it('sends the verifier from the cookie and the client secret only in the Basic header, uses the token once and stores it nowhere', async () => {
    mockProviders()
    const res = await xCallback('st', 'verifier-from-cookie')
    expect(res.status).toBe(302)
    const [tokenUrl, tokenInit] = globalThis.fetch.mock.calls[0]
    expect(tokenUrl).toBe('https://api.x.com/2/oauth2/token')
    const body = new URLSearchParams(String(tokenInit.body))
    expect(body.get('code_verifier')).toBe('verifier-from-cookie')
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('redirect_uri')).toBe('https://app.test/api/auth/x/callback')
    expect(body.has('client_secret')).toBe(false)
    expect(tokenInit.headers.authorization).toBe(`Basic ${Buffer.from('x-client-id:x-client-secret').toString('base64')}`)
    const [meUrl, meInit] = globalThis.fetch.mock.calls[1]
    expect(meUrl).toContain('user.fields=confirmed_email')
    expect(meInit.headers.authorization).toBe('Bearer x-access-token')
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    expect(JSON.stringify((await db.pg.query('select * from users')).rows)).not.toContain('x-access-token')
    const cleared = res.headers.getSetCookie()
    for (const name of ['xt_x_state', 'xt_x_pkce', 'xt_oauth_return', 'xt_oauth_popup']) {
      expect(cleared.some((c) => c.startsWith(`${name}=;`) && c.includes('Max-Age=0'))).toBe(true)
    }
  })

  it('reports an X failure as 502', async () => {
    globalThis.fetch.mockResolvedValue(Response.json({ error: 'invalid_request' }, { status: 400 }))
    expect((await xCallback()).status).toBe(502)
  })
})

describe('X sign-in rules (5a to 5c, 7)', () => {
  it('5c: a new X account with no confirmed email gets a new X-only account named after the X username', async () => {
    const github = await insert({ github_id: 50, github_email_hash: HASH })
    mockProviders()
    const res = await xCallback()
    expect(res.headers.get('location')).toBe('https://app.test/')
    const rows = await users()
    expect(rows).toHaveLength(2)
    const made = rows.find((r) => r.id !== github.id)
    expect(made).toMatchObject({ github_id: null, x_id: '777', login: 'xperson', x_email_hash: null })
    expect(sessionOf(res)).toMatchObject({ uid: made.id, login: 'xperson' })
    expect(await audits()).toEqual([])
  })

  it('5a: an account with this x_id signs in to it, and a second X sign-in reuses it', async () => {
    mockProviders()
    await xCallback()
    const first = (await users())[0]
    mockProviders({ xUser: { id: '777', username: 'renamed' } })
    const res = await xCallback()
    const rows = await users()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: first.id, login: 'renamed' })
    expect(sessionOf(res).uid).toBe(first.id)
  })

  it('5b: a confirmed X email equal to the verified GitHub email of exactly one account links to it, once, with one audit row', async () => {
    const github = await insert({ github_id: 50, login: 'octo', github_email_hash: HASH })
    mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: `  ${EMAIL} ` } })
    const res = await xCallback()
    expect(res.headers.get('location')).toBe('https://app.test/?linked=x')
    const rows = await users()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: github.id, github_id: 50, x_id: '777', login: 'octo', x_email_hash: HASH })
    expect(sessionOf(res)).toMatchObject({ uid: github.id, gh: '50' })
    const log = await audits()
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'link_x', outcome: 'done', actor_user_id: github.id, target_user_id: null })
    expect(log[0].details).toEqual({ provider: 'x', surface: 'web' })
    expect(JSON.stringify(log)).not.toMatch(/example\.com|@/)
    expect(JSON.stringify(log)).not.toContain(HASH)

    // The next X sign-in is rule 5a: no second link, no notice, no second audit row.
    mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
    const again = await xCallback()
    expect(again.headers.get('location')).toBe('https://app.test/')
    expect(await audits()).toHaveLength(1)
    expect((await users())[0].login).toBe('octo')
  })

  it('5b keeps return_to: the MCP consent page wins over the notice', async () => {
    await insert({ github_id: 50, github_email_hash: HASH })
    mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
    const res = await xCallback('st', 'v', `; xt_oauth_return=${encodeURIComponent('/api/oauth/authorize?client_id=a')}`)
    expect(res.headers.get('location')).toBe('https://app.test/api/oauth/authorize?client_id=a')
    expect((await users())[0].x_id).toBe('777')
  })

  it('does not link when the X email is missing or not confirmed', async () => {
    await insert({ github_id: 50, github_email_hash: HASH })
    mockProviders({ xUser: { id: '777', username: 'xperson', email: EMAIL } })
    await xCallback()
    const rows = await users()
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.github_id === 50).x_id).toBeNull()
  })

  it('does not link to an account that already has another x_id', async () => {
    await insert({ github_id: 50, x_id: '111', github_email_hash: HASH })
    mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
    await xCallback()
    expect((await users()).find((r) => r.github_id === 50).x_id).toBe('111')
    expect(await users()).toHaveLength(2)
  })

  it('does not link to the admin or the CI identity', async () => {
    for (const target of [{ github_id: Number(protectedGithubIds()[0]) }, { github_id: -1 }]) {
      await db.reset()
      await insert({ ...target, login: 'target', github_email_hash: HASH })
      mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
      const res = await xCallback()
      expect(res.headers.get('location')).toBe('https://app.test/')
      const rows = await users()
      expect(rows.find((r) => r.login === 'target').x_id).toBeNull()
      expect(rows.find((r) => r.login === 'xperson')).toMatchObject({ github_id: null, x_id: '777' })
      expect(await audits()).toEqual([])
    }
  })

  it('refuses the X sign-in when the confirmed email belongs to a suspended account: no session, no account, no link, no audit', async () => {
    for (const suspended of [{ github_id: 50, github_email_hash: HASH }, { x_id: '555', x_email_hash: HASH }]) {
      await db.reset()
      await insert({ ...suspended, login: 'suspended', suspended: true })
      // A second, healthy holder does not change the answer.
      await insert({ github_id: 51, login: 'other', github_email_hash: HASH })
      mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
      const res = await xCallback()
      expect(res.headers.get('location')).toBe('https://app.test/?suspended=1')
      expect(sessionOf(res)).toBeNull()
      const rows = await users()
      expect(rows.map((r) => r.login).sort()).toEqual(['other', 'suspended'])
      expect(rows.every((r) => r.x_id !== '777')).toBe(true)
      expect(await audits()).toEqual([])
      for (const name of ['xt_x_state', 'xt_x_pkce']) {
        expect(res.headers.getSetCookie().some((c) => c.startsWith(`${name}=;`) && c.includes('Max-Age=0'))).toBe(true)
      }
    }
  })

  it('a non-suspended single match still links after the suspension rule', async () => {
    const github = await insert({ github_id: 50, login: 'octo', github_email_hash: HASH })
    await insert({ github_id: 60, login: 'unrelated', github_email_hash: 'f'.repeat(64), suspended: true })
    mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
    const res = await xCallback()
    expect(res.headers.get('location')).toBe('https://app.test/?linked=x')
    expect((await users()).find((r) => r.id === github.id).x_id).toBe('777')
    expect((await audits()).map((a) => a.action)).toEqual(['link_x'])
  })

  it('without a confirmed email the suspension rule does not apply: a separate account', async () => {
    await insert({ github_id: 50, login: 'suspended', github_email_hash: HASH, suspended: true })
    mockProviders()
    const res = await xCallback()
    expect(res.headers.get('location')).toBe('https://app.test/')
    expect((await users()).find((r) => r.x_id === '777')).toMatchObject({ github_id: null })
  })

  it('7: two accounts with the same email hash: never link, sign in to a separate account', async () => {
    await insert({ github_id: 50, login: 'a', github_email_hash: HASH })
    await insert({ github_id: 51, login: 'b', github_email_hash: HASH })
    mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
    await xCallback()
    const rows = await users()
    expect(rows).toHaveLength(3)
    expect(rows.filter((r) => r.x_id !== null).map((r) => r.login)).toEqual(['xperson'])
  })

  it('7: an X-only account holding the same email also counts, so a GitHub account is not linked then', async () => {
    await insert({ github_id: 50, login: 'gh', github_email_hash: HASH })
    await insert({ x_id: '555', login: 'other-x', x_email_hash: HASH })
    mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
    await xCallback()
    expect((await users()).find((r) => r.login === 'gh').x_id).toBeNull()
  })

  it('9: a suspended account found by x_id gets no session, the same as on GitHub', async () => {
    await insert({ x_id: '777', login: 'xperson', suspended: true })
    mockProviders()
    const res = await xCallback()
    expect(res.headers.get('location')).toBe('https://app.test/?suspended=1')
    expect(sessionOf(res)).toBeNull()
  })

  it('a pop-up X sign-in answers the page that closes the pop-up', async () => {
    mockProviders()
    const res = await xCallback('st', 'v', '; xt_oauth_popup=1')
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('xt-signed-in')
    expect(sessionOf(res)).not.toBeNull()
  })
})

describe('GitHub sign-in with user:email (4, 6)', () => {
  const verified = [
    { email: 'other@example.com', primary: false, verified: true },
    { email: EMAIL, primary: true, verified: true }
  ]

  it('4: stores the hash of the verified primary email only, never the address', async () => {
    mockProviders({ emails: verified })
    await githubCallback()
    const row = (await users())[0]
    expect(row.github_email_hash).toBe(HASH)
    expect(JSON.stringify((await db.pg.query('select * from users')).rows).toLowerCase()).not.toContain('example.com')
  })

  it('4: an unverified primary email stores nothing', async () => {
    mockProviders({ emails: [{ email: EMAIL, primary: true, verified: false }] })
    await githubCallback()
    expect((await users())[0].github_email_hash).toBeNull()
  })

  it('4: an existing user gets the hash at the next sign-in; a failed emails call keeps it', async () => {
    const before = await insert({ github_id: 4242, login: 'octo' })
    mockProviders({ emails: verified })
    await githubCallback()
    expect((await users())[0]).toMatchObject({ id: before.id, github_email_hash: HASH })
    mockProviders({ emails: 500 })
    const res = await githubCallback()
    expect(res.status).toBe(302)
    expect((await users())[0].github_email_hash).toBe(HASH)
  })

  it('6: a new GitHub id whose verified email equals the X email of exactly one X-only account links to it', async () => {
    const xOnly = await insert({ x_id: '777', login: 'xperson', x_email_hash: HASH })
    mockProviders({ emails: verified })
    const res = await githubCallback()
    expect(res.headers.get('location')).toBe('https://app.test/?linked=github')
    const rows = await users()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: xOnly.id, github_id: 4242, x_id: '777', login: 'octo', github_email_hash: HASH })
    expect(sessionOf(res)).toMatchObject({ uid: xOnly.id, gh: '4242' })
    const log = await audits()
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'link_github', actor_user_id: xOnly.id })
    expect(log[0].details).toEqual({ provider: 'github', surface: 'web' })
  })

  it('refuses the GitHub sign-in when the verified email belongs to a suspended account: no session, no account, no link, no audit', async () => {
    for (const existing of [null, { github_id: 4242, login: 'octo' }]) {
      await db.reset()
      await insert({ x_id: '777', login: 'x1', x_email_hash: HASH, suspended: true })
      if (existing) await insert(existing)
      mockProviders({ emails: verified })
      const res = await githubCallback()
      expect(res.headers.get('location')).toBe('https://app.test/?suspended=1')
      expect(sessionOf(res)).toBeNull()
      const rows = await users()
      expect(rows.find((r) => r.login === 'x1').github_id).toBeNull()
      expect(rows.filter((r) => String(r.github_id) === '4242')).toHaveLength(existing ? 1 : 0)
      expect(rows.every((r) => r.github_email_hash === null)).toBe(true)
      expect(await audits()).toEqual([])
    }
  })

  it('a non-suspended X-only match still links on GitHub after the suspension rule', async () => {
    const xOnly = await insert({ x_id: '777', login: 'xperson', x_email_hash: HASH })
    await insert({ x_id: '999', login: 'unrelated', x_email_hash: 'e'.repeat(64), suspended: true })
    mockProviders({ emails: verified })
    const res = await githubCallback()
    expect(res.headers.get('location')).toBe('https://app.test/?linked=github')
    expect((await users()).find((r) => r.id === xOnly.id).github_id).toBe(4242)
  })

  it('6 and 7: no link with two matches or for the admin GitHub id', async () => {
    const cases = [
      async () => {
        await insert({ x_id: '777', login: 'x1', x_email_hash: HASH })
        await insert({ x_id: '778', login: 'x2', x_email_hash: HASH })
        return {}
      },
      async () => {
        await insert({ x_id: '777', login: 'x1', x_email_hash: HASH })
        return { github: { id: Number(protectedGithubIds()[0]), login: 'Shaked' } }
      }
    ]
    for (const setup of cases) {
      await db.reset()
      const { github } = await setup()
      mockProviders({ emails: verified, ...(github ? { github } : {}) })
      const res = await githubCallback()
      expect(res.headers.get('location')).toBe('https://app.test/')
      const rows = await users()
      expect(rows.filter((r) => r.x_id !== null).every((r) => r.github_id === null)).toBe(true)
      expect(await audits()).toEqual([])
    }
  })

  it('6: an unverified GitHub email never links', async () => {
    await insert({ x_id: '777', login: 'x1', x_email_hash: HASH })
    mockProviders({ emails: [{ email: EMAIL, primary: true, verified: false }] })
    await githubCallback()
    expect(await users()).toHaveLength(2)
  })
})

describe('admin and CI exempt from the suspended-email refusal (#842)', () => {
  const verified = [{ email: EMAIL, primary: true, verified: true }]
  const ADMIN = Number(protectedGithubIds()[0])
  const protectedIds = [ADMIN, -1]

  it('GitHub: an existing admin or CI account signs in past a suspended holder in either column; nothing links', async () => {
    for (const id of protectedIds) {
      for (const suspended of [{ x_id: '555', x_email_hash: HASH }, { github_id: 50, github_email_hash: HASH }]) {
        await db.reset()
        await db.pg.exec('delete from admin_audit')
        const own = await insert({ github_id: id, login: 'own' })
        await insert({ ...suspended, login: 'suspended', suspended: true })
        mockProviders({ emails: verified, github: { id, login: 'own', name: null, avatar_url: null } })
        const res = await githubCallback()
        expect(res.headers.get('location')).toBe('https://app.test/')
        expect(sessionOf(res)).toMatchObject({ uid: own.id, gh: String(id) })
        const rows = await users()
        expect(rows).toHaveLength(2)
        expect(rows.find((r) => r.login === 'suspended')).toMatchObject({ github_id: suspended.github_id ?? null, x_id: suspended.x_id ?? null })
        expect(rows.find((r) => r.id === own.id).x_id).toBeNull()
        expect(await audits()).toEqual([])
      }
    }
  })

  it('X: an X id that belongs to an admin or CI account signs in past a suspended holder; nothing links', async () => {
    for (const id of protectedIds) {
      for (const suspended of [{ x_id: '555', x_email_hash: HASH }, { github_id: 50, github_email_hash: HASH }]) {
        await db.reset()
        await db.pg.exec('delete from admin_audit')
        const own = await insert({ github_id: id, x_id: '777', login: 'own' })
        await insert({ ...suspended, login: 'suspended', suspended: true })
        mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
        const res = await xCallback()
        expect(res.headers.get('location')).toBe('https://app.test/')
        expect(sessionOf(res)).toMatchObject({ uid: own.id })
        const rows = await users()
        expect(rows).toHaveLength(2)
        expect(rows.find((r) => r.id === own.id)).toMatchObject({ login: 'own', x_id: '777' })
        expect(rows.find((r) => r.login === 'suspended')).toMatchObject({ github_id: suspended.github_id ?? null, x_id: suspended.x_id ?? null })
        expect(await audits()).toEqual([])
      }
    }
  })

  it('is not exempt: an existing normal account (GitHub or X), and an admin GitHub id with no account yet', async () => {
    const cases = [
      { setup: { github_id: 4242, login: 'octo' }, run: () => githubCallback(), mock: { emails: verified } },
      { setup: { x_id: '777', login: 'xperson' }, run: () => xCallback(), mock: { xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } } },
      { setup: { github_id: 4243, x_id: '777', login: 'linked' }, run: () => xCallback(), mock: { xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } } },
      { setup: null, run: () => githubCallback(), mock: { emails: verified, github: { id: ADMIN, login: 'Shaked' } } }
    ]
    for (const c of cases) {
      await db.reset()
      if (c.setup) await insert(c.setup)
      await insert({ x_id: '555', login: 'suspended', x_email_hash: HASH, suspended: true })
      mockProviders(c.mock)
      const res = await c.run()
      expect(res.headers.get('location')).toBe('https://app.test/?suspended=1')
      expect(sessionOf(res)).toBeNull()
      expect(await users()).toHaveLength(c.setup ? 2 : 1)
    }
  })

  it('no deadlock: each sign-in takes all its row locks in one statement, in id order', async () => {
    // Two accounts that hold each other's hash in their other column, signing in at once with different hashes, would
    // deadlock if each locked its own row first and the holders after. One locking statement per sign-in rules that out.
    await insert({ github_id: 4242, x_id: '777', login: 'a', github_email_hash: HASH, x_email_hash: 'a'.repeat(64) })
    await insert({ github_id: 50, x_id: '555', login: 'b', github_email_hash: 'a'.repeat(64), x_email_hash: HASH })
    const pgQuery = async (text, params = []) => {
      const result = await db.pg.query(text, params)
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    }
    const locking = []
    setQueryImpl(async (text, params) => {
      if (/for update/.test(text)) locking.push(text)
      return pgQuery(text, params)
    })
    try {
      mockProviders({ emails: verified, xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
      expect(sessionOf(await githubCallback())).not.toBeNull()
      expect(sessionOf(await xCallback())).not.toBeNull()
      expect(locking).toHaveLength(2)
      for (const text of locking) expect(text).toMatch(/order by id for update/)
    } finally {
      setQueryImpl(pgQuery)
    }
  })

  it('race: a suspension that commits just before the holders are read still refuses the sign-in', async () => {
    // The old code read suspensions once, unlocked, before the holders query. Commit a suspension in that window: the refusal
    // now reads suspended_at from the rows that query locks, so it sees it, and no account is created.
    const holder = await insert({ x_id: '555', login: 'holder', x_email_hash: HASH })
    const pgQuery = async (text, params = []) => {
      const result = await db.pg.query(text, params)
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    }
    let suspendedInWindow = false
    setQueryImpl(async (text, params) => {
      if (!suspendedInWindow && /order by id for update/.test(text)) {
        suspendedInWindow = true
        await pgQuery(SUSPEND_SQL, [holder.id, 'test', protectedGithubIds()])
      }
      return pgQuery(text, params)
    })
    try {
      mockProviders({ xUser: { id: '777', username: 'xperson', confirmed_email: EMAIL } })
      const res = await xCallback()
      expect(suspendedInWindow).toBe(true)
      expect(res.headers.get('location')).toBe('https://app.test/?suspended=1')
      expect((await users()).map((r) => r.login)).toEqual(['holder'])
    } finally {
      setQueryImpl(pgQuery)
    }
  })
})

describe('an X-only account elsewhere in the app', () => {
  it('signs in as a normal user and the admin can suspend it', async () => {
    mockProviders()
    const res = await xCallback()
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('xt_session=')).split(';')[0]
    const me = await (await route(apiRequest('/api/auth/me', { cookie }))).json()
    expect(me.user).toMatchObject({ login: 'xperson', role: 'user' })
    expect(JSON.stringify(me)).not.toMatch(/hash|email/i)
    const id = (await users())[0].id
    const { rows } = await db.pg.query(SUSPEND_SQL, [id, 'test', protectedGithubIds()])
    expect(rows).toHaveLength(1)
  })

  it('hashEmail trims and lowercases, and refuses what is not an address', () => {
    expect(hashEmail(` ${EMAIL}\n`)).toBe(HASH)
    expect(hashEmail('')).toBeNull()
    expect(hashEmail(undefined)).toBeNull()
    expect(hashEmail('no-at-sign')).toBeNull()
  })

  it('the database refuses an account with neither a GitHub id nor an X id', async () => {
    await expect(db.pg.query("insert into users (login) values ('nobody')")).rejects.toThrow(/users_has_identity/)
  })
})

describe('the AI app connection sign-in page', () => {
  async function signedOutAuthorizePage() {
    const reg = await route(
      apiRequest('/api/oauth/register', { method: 'POST', body: { client_name: 'Test Client', redirect_uris: ['http://localhost:4000/cb'] } })
    )
    const clientId = (await reg.json()).client_id
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: 'http://localhost:4000/cb',
      code_challenge: createHash('sha256').update('v'.repeat(43)).digest('base64url'),
      code_challenge_method: 'S256',
      state: 'st-1',
      resource: 'https://app.test/api'
    }).toString()
    const res = await route(apiRequest(`/api/oauth/authorize?${query}&__path=oauth/authorize`))
    expect(res.status).toBe(200)
    return { html: await res.text(), returnTo: encodeURIComponent(`/api/oauth/authorize?${query}`) }
  }

  it('offers X next to GitHub with the same return_to when the X keys are set', async () => {
    const { html, returnTo } = await signedOutAuthorizePage()
    expect(html).toContain(`href="https://app.test/api/auth/login?return_to=${returnTo}"`)
    expect(html).toContain(`href="https://app.test/api/auth/x/login?return_to=${returnTo}"`)
    expect(html).toContain('Continue with X')
  })

  it('offers only GitHub without the X keys', async () => {
    delete process.env.X_CLIENT_ID
    const { html } = await signedOutAuthorizePage()
    expect(html).toContain('Continue with GitHub')
    expect(html).not.toContain('Continue with X')
    expect(html).not.toContain('/api/auth/x/login')
  })
})
