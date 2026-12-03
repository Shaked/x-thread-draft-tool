// @vitest-environment node
// The owner reads and clears the views of a share link (E636 task S4, #672). Fake users alice and bob, fake IPs from 203.0.113.0/24.
import { decodeJwt } from 'jose'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { sealViewAs } from '../../server/admin/view-as.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

let db
let alice
let bob
let aliceCookie
let bobCookie
let draft

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 3001, login: 'alice', name: 'Alice A', avatar_url: 'https://avatars.example/alice.png' })
  bob = await db.insertUser({ github_id: 3002, login: 'bob', name: 'Bob B', avatar_url: 'https://avatars.example/bob.png' })
  aliceCookie = await db.cookieFor(alice)
  bobCookie = await db.cookieFor(bob)
  draft = await db.insertDraft(alice.id)
})

async function addView({ viewer = null, key, ref = 'a1b2c3d4e5f60718', ip = '203.0.113.0/24', ua = 'Chrome on Windows, desktop', bot = false, views = 1, seen = '2026-12-02T10:00:00Z', country = 'IL' }) {
  await db.pg.query(
    `insert into share_link_views (draft_id, owner_id, link_ref, viewer_user_id, format, first_seen_at, last_seen_at, views, ip_prefix, country, ua_summary, is_bot, dedupe_key)
     values ($1, $2, $3, $4, 'html', $5, $5, $6, $7, $8, $9, $10, $11)`,
    [draft.id, alice.id, ref, viewer, seen, views, viewer ? ip : ip, country, ua, bot, key ?? (viewer ? `user:${viewer}` : `anon:${ip}|${ua}`)]
  )
}
const get = (cookie, id = draft.id) => route(apiRequest(`/api/drafts/${id}/share-views`, { cookie }))
const count = async () => (await db.pg.query('select count(*)::int as n from share_link_views')).rows[0].n

describe('GET /api/drafts/:id/share-views', () => {
  it('is empty before anyone opens a link', async () => {
    const res = await get(aliceCookie)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ total_views: 0, unique_viewers: 0, viewers: [] })
  })

  it('counts people, shows a signed-in viewer by GitHub identity with no IP, and lists bots as apps outside the totals', async () => {
    await addView({ viewer: bob.id, views: 3, seen: '2026-12-02T12:00:00Z', ua: 'Safari on iOS, phone' })
    await addView({ ip: '203.0.113.0/24', views: 2, seen: '2026-12-02T11:00:00Z' })
    await addView({ ip: '203.0.113.0/24', ua: 'ClaudeBot, AI app', bot: true, views: 5, seen: '2026-12-02T10:00:00Z' })
    const body = await (await get(aliceCookie)).json()
    expect(body.total_views).toBe(5)
    expect(body.unique_viewers).toBe(2)
    expect(body.viewers.map((viewer) => viewer.kind)).toEqual(['user', 'anonymous', 'app'])
    const [user, anonymous, app] = body.viewers
    expect(user).toMatchObject({ login: 'bob', name: 'Bob B', avatar_url: 'https://avatars.example/bob.png', views: 3, device: 'phone', country: 'IL', link_ref: 'a1b2c3d4e5f60718' })
    expect(user).not.toHaveProperty('ip_prefix')
    expect(anonymous).toMatchObject({ ip_prefix: '203.0.113.0/24', views: 2, device: 'desktop', country: 'IL' })
    expect(anonymous).not.toHaveProperty('login')
    expect(app).toMatchObject({ name: 'ClaudeBot, AI app', views: 5 })
    expect(app).not.toHaveProperty('ip_prefix')
    expect(JSON.stringify(body)).not.toMatch(/token|user_agent|"ip"/)
  })

  it('counts the same viewer once across links, and keeps a row per link', async () => {
    await addView({ viewer: bob.id, ref: 'a1b2c3d4e5f60718' })
    await addView({ viewer: bob.id, ref: 'b1b2c3d4e5f60718', seen: '2026-12-02T09:00:00Z' })
    const body = await (await get(aliceCookie)).json()
    expect(body).toMatchObject({ total_views: 2, unique_viewers: 1 })
    expect(body.viewers.map((viewer) => viewer.link_ref)).toEqual(['a1b2c3d4e5f60718', 'b1b2c3d4e5f60718'])
  })

  it('merges one signed-in viewer on one link into one entry, even from another network or browser', async () => {
    await addView({ viewer: bob.id, key: 'user:b1', ip: '203.0.113.0/24', ua: 'Chrome on Windows, desktop', views: 2, seen: '2026-12-02T09:00:00Z' })
    await addView({ viewer: bob.id, key: 'user:b1', ip: '203.0.113.0/24', ua: 'Safari on iOS, phone', country: 'US', views: 1, seen: '2026-12-02T11:00:00Z' })
    const body = await (await get(aliceCookie)).json()
    expect(body).toMatchObject({ total_views: 3, unique_viewers: 1 })
    expect(body.viewers).toHaveLength(1)
    expect(body.viewers[0]).toMatchObject({ login: 'bob', views: 3, device: 'phone', country: 'US', first_seen_at: '2026-12-02T09:00:00.000Z', last_seen_at: '2026-12-02T11:00:00.000Z' })
  })

  it('is 404 for another user, an unknown draft and a bad id; 401 signed out', async () => {
    await addView({ viewer: bob.id })
    expect((await get(bobCookie)).status).toBe(404)
    expect((await get(aliceCookie, '00000000-0000-4000-8000-000000000000')).status).toBe(404)
    expect((await get(aliceCookie, 'not-a-uuid')).status).toBe(404)
    expect((await get(undefined)).status).toBe(401)
  })

  it('is 403 "Viewing as cannot open drafts." for a view-as caller, with no view data in the answer', async () => {
    await addView({ viewer: bob.id })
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
    const res = await route(apiRequest(`/api/drafts/${draft.id}/share-views`, { cookie: `${adminCookie}; xt_view_as=${claim}`, headers: { 'x-xt-admin': '1' } }))
    expect([res.status, (await res.json()).error]).toEqual([403, 'Viewing as cannot open drafts.'])
  })
})

describe('DELETE /api/drafts/:id/share-views', () => {
  it('is 403 for a view-as caller and leaves the views as they were (the session refuses every write while viewing as another user)', async () => {
    await addView({ viewer: bob.id })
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
    const res = await route(apiRequest(`/api/drafts/${draft.id}/share-views`, { method: 'DELETE', cookie: `${adminCookie}; xt_view_as=${claim}`, headers: { 'x-xt-admin': '1' } }))
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/^Viewing as alice: read-only/)
    expect(await count()).toBe(1)
  })


  it('clears the views of the draft only, for its owner only', async () => {
    const other = await db.insertDraft(alice.id)
    await addView({ viewer: bob.id })
    await db.pg.query(
      "insert into share_link_views (draft_id, owner_id, link_ref, format, dedupe_key) values ($1, $2, 'a1b2c3d4e5f60718', 'html', 'anon:-|-')",
      [other.id, alice.id]
    )
    const del = (cookie) => route(apiRequest(`/api/drafts/${draft.id}/share-views`, { method: 'DELETE', cookie }))
    expect((await del(bobCookie)).status).toBe(404)
    expect((await del(undefined)).status).toBe(401)
    expect(await count()).toBe(2)
    const res = await del(aliceCookie)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, cleared: 1 })
    expect(await count()).toBe(1)
    expect(await (await get(aliceCookie)).json()).toEqual({ total_views: 0, unique_viewers: 0, viewers: [] })
  })
})
