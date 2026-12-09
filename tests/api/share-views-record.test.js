// @vitest-environment node
// Recording a share-link view (E636 task S3). Fake users and fake IPs from 203.0.113.0/24 only.
import { decodeJwt } from 'jose'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const pendingWrites = []
vi.mock('@vercel/functions', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, waitUntil: (promise) => pendingWrites.push(promise) }
})
vi.mock('../../server/blob.js', () => ({ putBlob: vi.fn(), deleteBlobUrls: vi.fn(async () => {}) }))

import { sealViewAs } from '../../server/admin/view-as.js'
import { route } from '../../server/router.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'
let db
let alice
let bob
let draft

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  pendingWrites.length = 0
  alice = await db.insertUser({ github_id: 1, login: 'alice', name: 'Alice Example' })
  bob = await db.insertUser({ github_id: 2, login: 'bob', name: 'Bob Example' })
  draft = await db.insertDraft(alice.id, { title: 'Secret launch title' })
  await setFlag('on')
})

async function setFlag(value) {
  // The audience is all, so the owner (not an admin account) gets the flag's value (#956).
  await db.setFlagConfig('share_views', 'all', value)
}

async function newToken({ oneTime = true } = {}) {
  const res = await route(
    apiRequest(`/api/drafts/${draft.id}/share-tokens`, { method: 'POST', cookie: await db.cookieFor(alice), body: { one_time: oneTime } })
  )
  return (await res.json()).token
}

/** Opens a link and waits for the recording write. */
async function open(token, { ext = '.md', cookie, ip = '203.0.113.7', country = 'DE', ua = CHROME, extra = {} } = {}) {
  const headers = { ...extra }
  if (ip) headers['x-real-ip'] = ip
  if (country) headers['x-vercel-ip-country'] = country
  if (ua) headers['user-agent'] = ua
  const res = await route(apiRequest(`/api/share/${token}${ext}`, { cookie, headers }))
  await Promise.all(pendingWrites.splice(0))
  return res
}

const rows = async () => (await db.pg.query('select * from share_link_views order by first_seen_at')).rows

describe('recording a share view', () => {
  it('a one-time link records exactly one row, with a prefix, country and summary only', async () => {
    const token = await newToken()
    expect((await open(token)).status).toBe(200)
    expect((await open(token)).status).toBe(410)
    const all = await rows()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({
      draft_id: draft.id,
      owner_id: alice.id,
      viewer_user_id: null,
      format: 'md',
      views: 1,
      ip_prefix: '203.0.113.0/24',
      country: 'DE',
      ua_summary: 'Chrome on Windows, desktop',
      is_bot: false
    })
    expect(all[0].dedupe_key).toBe('anon:203.0.113.0/24|Chrome on Windows, desktop')
  })

  it('records nothing for an expired link or a bad token', async () => {
    const token = await newToken({ oneTime: false })
    await db.pg.query("update share_tokens set expires_at = now() - interval '1 minute'")
    expect((await open(token)).status).toBe(410)
    expect((await open('not-a-token')).status).toBe(400)
    expect(await rows()).toHaveLength(0)
  })

  it('records nothing while the owner flag is off', async () => {
    await setFlag('off')
    expect((await open(await newToken())).status).toBe(200)
    expect(await rows()).toHaveLength(0)
  })

  it("does not record the owner's own view", async () => {
    expect((await open(await newToken(), { cookie: await db.cookieFor(alice) })).status).toBe(200)
    expect(await rows()).toHaveLength(0)
  })

  it('records a signed-in viewer by id', async () => {
    await open(await newToken(), { ext: '.html', cookie: await db.cookieFor(bob) })
    const all = await rows()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ viewer_user_id: bob.id, format: 'html', dedupe_key: `user:${bob.id}` })
  })

  it('records an admin in view-as as the admin, not the person viewed', async () => {
    const admin = await db.insertUser({ github_id: 960015, login: 'shaked', name: 'Admin' })
    const adminCookie = await db.cookieFor(admin)
    const claim = await sealViewAs({
      adminUid: admin.id,
      adminJti: decodeJwt(adminCookie.split('=')[1]).jti,
      targetUid: bob.id,
      targetGh: '2',
      targetLogin: 'bob',
      reason: 't',
      vid: 'v-share'
    })
    await open(await newToken(), { cookie: `${adminCookie}; xt_view_as=${claim}` })
    const all = await rows()
    expect(all).toHaveLength(1)
    expect(all[0].viewer_user_id).toBe(admin.id)
  })

  it('a bad cookie or Authorization header still gets the page and records an anonymous view', async () => {
    const res = await open(await newToken(), { cookie: 'xt_session=garbage', extra: { authorization: 'Bearer nonsense' } })
    expect(res.status).toBe(200)
    expect((await rows())[0].viewer_user_id).toBeNull()
  })

  it('stores null for a missing IP or country, and ignores x-forwarded-for', async () => {
    await open(await newToken(), { ip: null, country: null, extra: { 'x-forwarded-for': '203.0.113.99, 203.0.113.98' } })
    const [row] = await rows()
    expect(row.ip_prefix).toBeNull()
    expect(row.country).toBeNull()
  })

  it('stores a bot with is_bot', async () => {
    await open(await newToken(), { ua: 'Mozilla/5.0 (compatible; GPTBot/1.1)' })
    expect(await rows()).toMatchObject([{ is_bot: true, ua_summary: 'GPTBot, AI app' }])
  })

  it('a failed insert still returns the same 200 body and logs no IP, agent or token', async () => {
    const token = await newToken({ oneTime: false })
    const same = await open(token)
    const expected = await same.text()
    await db.pg.query('delete from share_link_views')
    await db.pg.query('alter table share_link_views add constraint no_rows check (false)')
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await open(token, { ext: '.md' })
      expect(res.status).toBe(200)
      expect(await res.text()).toBe(expected)
      const logged = spy.mock.calls.map((call) => call.join(' ')).join('\n')
      expect(logged).toContain('[share-views] record failed')
      for (const secret of [token, '203.0.113', 'Chrome', 'Mozilla']) expect(logged).not.toContain(secret)
    } finally {
      spy.mockRestore()
      await db.pg.query('alter table share_link_views drop constraint no_rows')
    }
  })

  it('a page refresh (refresh=1) does not add a view, but a first open with it is still recorded', async () => {
    const token = await newToken({ oneTime: false })
    await open(token, { ext: '?format=html&refresh=1' })
    let all = await rows()
    expect(all).toHaveLength(1)
    expect(all[0].views).toBe(1)
    await db.pg.query("update share_link_views set last_seen_at = now() - interval '10 minutes'")
    await open(token, { ext: '?format=html&refresh=1' })
    all = await rows()
    expect(all).toHaveLength(1)
    expect(all[0].views).toBe(1)
    expect(Date.now() - new Date(all[0].last_seen_at).getTime()).toBeLessThan(60000)
    await open(token, { ext: '?format=html' })
    expect((await rows())[0].views).toBe(2)
  })

  it('dedupes the same viewer within 30 minutes, then adds a row after the window', async () => {
    const token = await newToken({ oneTime: false })
    await open(token)
    await open(token)
    let all = await rows()
    expect(all).toHaveLength(1)
    expect(all[0].views).toBe(2)
    await open(token, { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' })
    expect(await rows()).toHaveLength(2)
    await db.pg.query("update share_link_views set last_seen_at = now() - interval '31 minutes'")
    await open(token)
    all = await rows()
    expect(all).toHaveLength(3)
  })

  it('adds at most 500 new rows per draft per UTC day, then only updates', async () => {
    const token = await newToken({ oneTime: false })
    await db.pg.query(
      `insert into share_link_views (draft_id, owner_id, link_ref, format, dedupe_key)
       select $1, $2, '0123456789abcdef', 'md', 'anon:filler' || g from generate_series(1, 500) g`,
      [draft.id, alice.id]
    )
    await open(token, { ua: 'Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0' })
    expect((await db.pg.query('select count(*)::int as n from share_link_views')).rows[0].n).toBe(500)
    // An existing key still updates when the cap is full.
    await db.pg.query("update share_link_views set dedupe_key = 'anon:203.0.113.0/24|Chrome on Windows, desktop' where dedupe_key = 'anon:filler1'")
    await open(token)
    const updated = (await db.pg.query("select views from share_link_views where dedupe_key like 'anon:203.0.113.0/24%'")).rows
    expect(updated).toEqual([{ views: 2 }])
    // Rows of yesterday do not count against today.
    await db.pg.query("update share_link_views set first_seen_at = now() - interval '2 days'")
    await open(token, { ua: 'Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0' })
    expect((await db.pg.query('select count(*)::int as n from share_link_views')).rows[0].n).toBe(501)
  })

  it('no row holds the token or the title', async () => {
    const token = await newToken({ oneTime: false })
    await open(token)
    await open(token, { cookie: await db.cookieFor(bob), ext: '.html' })
    const text = JSON.stringify(await rows())
    expect(text).not.toContain(token)
    expect(text).not.toContain('Secret launch title')
    expect(text).not.toContain('203.0.113.7"')
  })
})
