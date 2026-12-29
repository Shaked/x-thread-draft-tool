// @vitest-environment node
// #956: every feature flag has one audience (none, admin or all) and one on-value, stored once on the server.
// The migration starts every flag at audience admin with the admin's value; /api/auth/me, the share page and the encryption paths
// give a non-admin account the default unless the audience is all.
import { readFileSync } from 'node:fs'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { effectiveFlags, loadFlagConfig } from '../../server/admin/flags.js'
import { encryptionModeSql, flagJoin } from '../../server/admin/flag-sql.js'
import { userEncryptionStats } from '../../server/encryption-stats.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

const HEADER = { 'x-xt-admin': '1' }
const MIGRATION = readFileSync('db/migrations/025_feature_flag_audience.sql', 'utf8')

let db
let admin
let normal
let adminCookie
let normalCookie

beforeAll(async () => {
  db = await setupTestDb()
  await db.reset()
  admin = await db.insertUser({ github_id: 960015, login: 'shaked' })
  normal = await db.insertUser({ github_id: 1, login: 'alice' })
  adminCookie = await db.cookieFor(admin)
  normalCookie = await db.cookieFor(normal)
})

beforeEach(async () => {
  await db.pg.query("update feature_flags set audience = 'admin', value = case name when 'share_views' then 'off' when 'encryption' then 'shadow' else 'default' end")
  await db.pg.query("update users set ui_flags = '{}'::jsonb")
  await db.pg.query('delete from admin_audit')
})

const me = async (cookie) => (await (await route(apiRequest('/api/auth/me', { cookie }))).json()).user.flags
const post = (body, cookie = adminCookie) => route(apiRequest('/api/admin/flags', { method: 'POST', cookie, headers: HEADER, body }))
const setConfig = (name, audience, value) => db.setFlagConfig(name, audience, value)

describe('the migration', () => {
  it('starts every flag at audience admin with the value of the admin account, and the default for a missing or unknown value', async () => {
    await db.pg.query('delete from feature_flags')
    await db.pg.query('update users set ui_flags = $2::jsonb where id = $1', [admin.id, JSON.stringify({ look: 'rare', encryption: 'yes', share_views: 'sometimes' })])
    await db.pg.exec(MIGRATION)
    const { rows } = await db.pg.query('select name, audience, value from feature_flags order by name')
    expect(rows).toEqual([
      { name: 'components', audience: 'admin', value: 'default' },
      { name: 'encryption', audience: 'admin', value: 'yes' },
      { name: 'look', audience: 'admin', value: 'rare' },
      { name: 'share_views', audience: 'admin', value: 'off' }
    ])
    // Run again: nothing changes (idempotent), and another account's own value is never read.
    await db.pg.query("update feature_flags set audience = 'all' where name = 'look'")
    await db.pg.exec(MIGRATION)
    expect((await db.pg.query("select audience from feature_flags where name = 'look'")).rows[0].audience).toBe('all')
    expect((await db.pg.query('select ui_flags from users where id = $1', [normal.id])).rows[0].ui_flags).toEqual({})
  })
})

describe('/api/auth/me tells each account what it gets', () => {
  it.each([
    ['none', 'default', 'default'],
    ['admin', 'rare', 'default'],
    ['all', 'rare', 'rare']
  ])('audience %s: the admin gets %s and a normal account gets %s, whatever is stored on the account', async (audience, forAdmin, forNormal) => {
    await setConfig('look', audience, 'rare')
    await setConfig('components', audience, 'rare')
    // Old values on the account rows (the old home of the flags) change nothing.
    await db.pg.query('update users set ui_flags = $1::jsonb', [JSON.stringify({ look: 'rare', components: 'rare' })])
    const adminFlags = await me(adminCookie)
    const normalFlags = await me(normalCookie)
    expect([adminFlags.look, adminFlags.components]).toEqual([audience === 'none' ? 'default' : forAdmin, audience === 'none' ? 'default' : forAdmin])
    expect([normalFlags.look, normalFlags.components]).toEqual([forNormal, forNormal])
  })

  it('answers the ten flags and nothing about the audience', async () => {
    expect(await me(normalCookie)).toEqual({ look: 'default', components: 'default', share_views: 'off', encryption: 'shadow', header: 'right', marks: 'off', mark_brush: 'off', mark_media: 'off', mark_hooks: 'off', mark_kinds: 'off', slim_header: 'off', writing_rules: 'off', mcp_write_card: 'get_draft_only' })
  })
})

describe('an admin viewing as a normal account (the cause of the preview cards a normal account showed, #956)', () => {
  // While the admin views as another account, /auth/me keeps role admin but answers the viewed account's flags. The old client decided
  // from the role, so the viewed account showed the admin's Rare UI components. The flags now come from the viewed account.
  const viewing = async () => {
    const started = await post2('/api/admin/view-as', { user_id: normal.id, reason: 'support request' })
    const mark = started.headers.getSetCookie().find((c) => c.startsWith('xt_view_as=')).split(';')[0]
    return (await (await route(apiRequest('/api/auth/me', { cookie: `${adminCookie}; ${mark}` }))).json()).user
  }
  const post2 = (path, body) => route(apiRequest(path, { method: 'POST', cookie: adminCookie, headers: HEADER, body }))

  it.each(['none', 'admin'])('audience %s: look and components at rare, and the viewed account gets the default', async (audience) => {
    await setConfig('look', audience, 'rare')
    await setConfig('components', audience, 'rare')
    const user = await viewing()
    expect(user).toMatchObject({ login: 'alice', role: 'admin', view_as: { login: 'alice' } })
    expect(user.flags).toEqual({ look: 'default', components: 'default', share_views: 'off', encryption: 'shadow', header: 'right', marks: 'off', mark_brush: 'off', mark_media: 'off', mark_hooks: 'off', mark_kinds: 'off', slim_header: 'off', writing_rules: 'off', mcp_write_card: 'get_draft_only' })
    expect(user.flags_covered).toMatchObject({ look: false, components: false })
  })

  it('audience all: the viewed account gets the value, as it does without view-as', async () => {
    await setConfig('look', 'all', 'rare')
    await setConfig('components', 'all', 'rare')
    expect((await viewing()).flags).toMatchObject({ look: 'rare', components: 'rare' })
  })
})

describe('the marks flag (docs/plans/draft-marks.md section 8)', () => {
  beforeEach(async () => {
    await db.pg.query("delete from feature_flags where name = 'marks'")
  })

  it('is off for everyone, the admin too, until the admin sets it (no seed row)', async () => {
    expect((await me(adminCookie)).marks).toBe('off')
    expect((await me(normalCookie)).marks).toBe('off')
    expect((await loadFlagConfig()).marks).toEqual({ audience: 'admin', value: 'off' })
  })

  it.each([
    ['none', 'off', 'off'],
    ['admin', 'on', 'off'],
    ['all', 'on', 'on']
  ])('audience %s with value on: the admin gets %s and a normal account %s', async (audience, forAdmin, forNormal) => {
    expect((await post({ name: 'marks', value: 'on', audience })).status).toBe(200)
    expect((await me(adminCookie)).marks).toBe(forAdmin)
    expect((await me(normalCookie)).marks).toBe(forNormal)
  })

  it('the admin sets the value and the audience over REST, and a bad value is refused', async () => {
    expect((await post({ name: 'marks', value: 'on' })).status).toBe(200)
    expect((await post({ name: 'marks', audience: 'all' })).status).toBe(200)
    expect((await me(normalCookie)).marks).toBe('on')
    expect((await post({ name: 'marks', value: 'blue' })).status).toBe(400)
  })
})

describe('the mark_brush flag (docs/plans/draft-marks-brush.md Task 1)', () => {
  beforeEach(async () => {
    await db.pg.query("delete from feature_flags where name = 'mark_brush'")
  })

  it('is off for everyone, the admin too, until the admin sets it (no seed row)', async () => {
    expect((await me(adminCookie)).mark_brush).toBe('off')
    expect((await me(normalCookie)).mark_brush).toBe('off')
    expect((await loadFlagConfig()).mark_brush).toEqual({ audience: 'admin', value: 'off' })
  })

  it.each([
    ['none', 'off', 'off'],
    ['admin', 'on', 'off'],
    ['all', 'on', 'on']
  ])('audience %s with value on: the admin gets %s and a normal account %s', async (audience, forAdmin, forNormal) => {
    expect((await post({ name: 'mark_brush', value: 'on', audience })).status).toBe(200)
    expect((await me(adminCookie)).mark_brush).toBe(forAdmin)
    expect((await me(normalCookie)).mark_brush).toBe(forNormal)
  })

  it('the admin sets the value and the audience over REST, a bad value is refused, and it does not touch the marks flag', async () => {
    expect((await post({ name: 'mark_brush', value: 'on' })).status).toBe(200)
    expect((await post({ name: 'mark_brush', audience: 'all' })).status).toBe(200)
    expect((await me(normalCookie)).mark_brush).toBe('on')
    expect((await me(normalCookie)).marks).toBe('off')
    expect((await post({ name: 'mark_brush', value: 'brush' })).status).toBe(400)
  })
})

describe('/api/auth/me says which flags cover the account', () => {
  it.each([
    ['none', false, false],
    ['admin', true, false],
    ['all', true, true]
  ])('audience %s: the admin %s, a normal account %s', async (audience, forAdmin, forNormal) => {
    await setConfig('share_views', audience, 'on')
    const covered = async (cookie) => (await (await route(apiRequest('/api/auth/me', { cookie }))).json()).user.flags_covered.share_views
    expect(await covered(adminCookie)).toBe(forAdmin)
    expect(await covered(normalCookie)).toBe(forNormal)
  })
})

describe('the share page notice follows the audience of share_views', () => {
  it.each([
    ['none', false, false],
    ['admin', true, false],
    ['all', true, true]
  ])('audience %s: the admin owner %s, a normal owner %s', async (audience, forAdmin, forNormal) => {
    await setConfig('share_views', audience, 'on')
    const adminDraft = await db.insertDraft(admin.id, { title: 'Admin draft' })
    const normalDraft = await db.insertDraft(normal.id, { title: 'Normal draft' })
    const notice = async (owner, draft) => {
      const { token } = await (await route(apiRequest(`/api/drafts/${draft.id}/share-tokens`, { method: 'POST', cookie: await db.cookieFor(owner), body: { one_time: false } }))).json()
      const { rows } = await db.pg.query('select count(*)::int as n from share_link_views')
      const before = rows[0].n
      await route(apiRequest(`/api/share/${token}.md`, { headers: { 'x-real-ip': '203.0.113.9' } }))
      return (await db.pg.query('select count(*)::int as n from share_link_views')).rows[0].n > before
    }
    expect(await notice(admin, adminDraft)).toBe(forAdmin)
    expect(await notice(normal, normalDraft)).toBe(forNormal)
  })
})

describe('the encryption mode follows the audience, in JavaScript and in SQL', () => {
  const sqlMode = async (userId) => (await db.pg.query(`select ${encryptionModeSql()} as mode from users u ${flagJoin('encryption')} where u.id = $1`, [userId])).rows[0].mode

  it('both give the same answer for every audience, value, account kind and own value', async () => {
    for (const audience of ['none', 'admin', 'all']) {
      for (const value of ['shadow', 'no', 'yes']) {
        for (const own of [undefined, 'shadow', 'no', 'yes']) {
          await setConfig('encryption', audience, value)
          await db.pg.query("update users set ui_flags = '{}'::jsonb")
          if (own) await db.pg.query("update users set ui_flags = jsonb_build_object('encryption', $1::text)", [own])
          const config = await loadFlagConfig()
          const label = `${audience}/${value}/${own}`
          for (const [user, githubId] of [[admin, 960015], [normal, 1]]) {
            const js = effectiveFlags(config, { githubId, ownEncryption: own }).encryption
            expect(await sqlMode(user.id), `${label} ${githubId}`).toBe(js)
          }
        }
      }
    }
  })

  it('a normal account is shadow under none and admin, gets the value under all, and keeps the value the admin set for it unless none', async () => {
    await setConfig('encryption', 'admin', 'yes')
    expect(await sqlMode(normal.id)).toBe('shadow')
    expect(await sqlMode(admin.id)).toBe('yes')
    await setConfig('encryption', 'all', 'yes')
    expect(await sqlMode(normal.id)).toBe('yes')
    await setConfig('encryption', 'admin', 'shadow')
    await db.pg.query("update users set ui_flags = jsonb_build_object('encryption', 'no') where id = $1", [normal.id])
    expect(await sqlMode(normal.id)).toBe('no')
    expect((await userEncryptionStats(normal.id)).mode).toBe('no')
    await setConfig('encryption', 'none', 'yes')
    expect(await sqlMode(normal.id)).toBe('shadow')
    expect(await sqlMode(admin.id)).toBe('shadow')
    expect((await userEncryptionStats(normal.id)).mode).toBe('shadow')
  })

  it('a missing row reads as audience admin with the default', async () => {
    await db.pg.query("delete from feature_flags where name = 'encryption'")
    try {
      expect(await sqlMode(normal.id)).toBe('shadow')
      expect((await loadFlagConfig()).encryption).toEqual({ audience: 'admin', value: 'shadow' })
    } finally {
      await db.pg.query("insert into feature_flags (name, audience, value) values ('encryption', 'admin', 'shadow')")
    }
  })
})

describe('the admin sets the audience', () => {
  const rows = async (action) => (await db.pg.query('select * from admin_audit where action = $1 order by created_at', [action])).rows

  it('lists the audience, the on-value and what this admin gets', async () => {
    await setConfig('look', 'none', 'rare')
    const { flags } = await (await route(apiRequest('/api/admin/flags', { cookie: adminCookie, headers: HEADER }))).json()
    expect(flags.find((f) => f.name === 'look')).toMatchObject({ audience: 'none', audiences: ['none', 'admin', 'all'], value: 'rare', effective: 'default', default: 'default' })
  })

  it('sets the audience, stores it once for everyone and writes one audit row; the account rows stay untouched', async () => {
    const res = await post({ name: 'look', audience: 'all' })
    expect(res.status).toBe(200)
    expect((await res.json()).flags.find((f) => f.name === 'look')).toMatchObject({ audience: 'all', value: 'default' })
    expect((await db.pg.query("select audience from feature_flags where name = 'look'")).rows[0].audience).toBe('all')
    const audit = await rows('set_flag_audience')
    expect(audit).toHaveLength(1)
    expect(audit[0].details).toEqual({ flag: 'look', from: 'admin', to: 'all', surface: 'web' })
    expect(await rows('set_flag')).toHaveLength(0)
    expect((await db.pg.query('select ui_flags from users')).rows.every((row) => Object.keys(row.ui_flags).length === 0)).toBe(true)
    // A normal account now gets the value the admin picks.
    await post({ name: 'look', value: 'rare' })
    expect((await me(normalCookie)).look).toBe('rare')
    await post({ name: 'look', audience: 'none' })
    expect((await me(normalCookie)).look).toBe('default')
    expect((await me(adminCookie)).look).toBe('default')
  })

  it('sets the value and the audience together with one audit row for each, and refuses a bad audience or an empty change', async () => {
    expect((await post({ name: 'components', value: 'rare', audience: 'all' })).status).toBe(200)
    expect(await rows('set_flag_audience')).toHaveLength(1)
    expect((await rows('set_flag')).at(-1).details).toMatchObject({ flag: 'components', from: 'default', to: 'rare' })
    for (const body of [{ name: 'look', audience: 'everyone' }, { name: 'look' }, { name: 'look', audience: 5 }]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400)
    }
    expect(await rows('set_flag_audience')).toHaveLength(1)
  })

  it('a normal account cannot set an audience', async () => {
    expect((await post({ name: 'look', audience: 'all' }, normalCookie)).status).toBe(404)
    expect((await db.pg.query("select audience from feature_flags where name = 'look'")).rows[0].audience).toBe('admin')
  })

  it('refuses to set a value on the admin account, which follows the flag', async () => {
    const res = await route(apiRequest(`/api/admin/users/${admin.id}/encryption`, { method: 'POST', cookie: adminCookie, headers: HEADER, body: { value: 'yes', confirm_login: 'shaked' } }))
    expect(res.status).toBe(400)
    expect((await db.pg.query('select ui_flags from users where id = $1', [admin.id])).rows[0].ui_flags).toEqual({})
  })
})

describe('the slim_header flag (#1022 Task 1)', () => {
  beforeEach(async () => {
    await db.pg.query("delete from feature_flags where name = 'slim_header'")
  })

  it('is off for everyone, the admin too, until the admin sets it (no seed row)', async () => {
    expect((await me(adminCookie)).slim_header).toBe('off')
    expect((await me(normalCookie)).slim_header).toBe('off')
  })

  it.each([
    ['none', 'off', 'off'],
    ['admin', 'on', 'off'],
    ['all', 'on', 'on']
  ])('audience %s with value on: the admin gets %s and a normal account %s', async (audience, forAdmin, forNormal) => {
    expect((await post({ name: 'slim_header', value: 'on', audience })).status).toBe(200)
    expect((await me(adminCookie)).slim_header).toBe(forAdmin)
    expect((await me(normalCookie)).slim_header).toBe(forNormal)
  })
})

describe('the mark_media flag (docs/plans/mark-media.md section 5)', () => {
  beforeEach(async () => {
    await db.pg.query("delete from feature_flags where name = 'mark_media'")
  })

  it('is off for everyone, the admin too, until the admin sets it (no seed row)', async () => {
    expect((await me(adminCookie)).mark_media).toBe('off')
    expect((await me(normalCookie)).mark_media).toBe('off')
    expect((await loadFlagConfig()).mark_media).toEqual({ audience: 'admin', value: 'off' })
  })

  it('follows its audience and does not touch the marks flag', async () => {
    expect((await post({ name: 'mark_media', value: 'on', audience: 'admin' })).status).toBe(200)
    expect((await me(adminCookie)).mark_media).toBe('on')
    expect((await me(normalCookie)).mark_media).toBe('off')
    expect((await post({ name: 'mark_media', audience: 'all' })).status).toBe(200)
    expect((await me(normalCookie)).mark_media).toBe('on')
    expect((await me(normalCookie)).marks).toBe('off')
  })
})

describe('the mark_kinds flag (docs/plans/mark-kinds.md section 5)', () => {
  beforeEach(async () => {
    await db.pg.query("delete from feature_flags where name = 'mark_kinds'")
  })

  it('is off for everyone, the admin too, until the admin sets it (no seed row)', async () => {
    expect((await me(adminCookie)).mark_kinds).toBe('off')
    expect((await me(normalCookie)).mark_kinds).toBe('off')
    expect((await loadFlagConfig()).mark_kinds).toEqual({ audience: 'admin', value: 'off' })
  })

  it('follows its audience and does not touch the marks flag', async () => {
    expect((await post({ name: 'mark_kinds', value: 'on', audience: 'admin' })).status).toBe(200)
    expect((await me(adminCookie)).mark_kinds).toBe('on')
    expect((await me(normalCookie)).mark_kinds).toBe('off')
    expect((await post({ name: 'mark_kinds', audience: 'all' })).status).toBe(200)
    expect((await me(normalCookie)).mark_kinds).toBe('on')
    expect((await me(normalCookie)).marks).toBe('off')
  })
})
