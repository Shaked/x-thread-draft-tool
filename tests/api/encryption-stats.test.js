// @vitest-environment node
// #764: encryption stats for the admin (all users) and for each user, and the admin setting another account's `encryption` flag.
// Fake data and a constant fake master only. The setup is in helpers/encrypt-drafts.js.
import { beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { adminEncryptionStats, userEncryptionStats } from '../../server/encryption-stats.js'
import { ADMIN_LIMITS } from '../../server/admin/limits.js'
import { ADMIN_TOOLS, listAdminTools } from '../../server/mcp/admin-tools.js'
import { MARK, alice, bob, carol, fixture, backupsOf, q, run, setFlag, t, useEncryptSetup } from './helpers/encrypt-drafts.js'
import { apiRequest } from './helpers/db.js'

useEncryptSetup()

const HEADER = { 'x-xt-admin': '1' }
// The admin row and its cookie are made once per test: the seed deletes every user before each test, so each test starts without one.
let adminCookie
beforeEach(() => {
  adminCookie = undefined
})
const asAdmin = async (path, init = {}) => {
  adminCookie ??= await t.cookieFor(await t.insertUser({ github_id: 960015, login: 'shaked' }))
  return route(apiRequest(path, { cookie: adminCookie, headers: HEADER, ...init }))
}

describe('counts', () => {
  it('before the job: everything is plain, nothing has a backup; locked drafts are left out', async () => {
    const stats = await adminEncryptionStats()
    expect(stats.tables.drafts).toMatchObject({ rows: 4, plain: 4, current: 0, older: 0, with_backup: 0 })
    expect(stats.tables.draft_revisions.plain).toBe(stats.tables.draft_revisions.rows)
    expect(stats.total.rows).toBe(stats.tables.drafts.rows + stats.tables.draft_revisions.rows + stats.tables.draft_post_versions.rows)
    const carol = stats.users.find((user) => user.login === 'carol')
    expect(carol.total.rows).toBe(0)
    expect(stats.users.map((user) => user.mode)).toEqual(['shadow', 'shadow', 'shadow'])
    expect(stats.modes).toEqual({ shadow: 3, no: 0, yes: 0 })
  })

  it('after the job (shadow): sealed with the current key, every row has a backup; per user counts add up to the total', async () => {
    await run('apply')
    const stats = await adminEncryptionStats()
    for (const table of Object.values(stats.tables)) {
      expect(table.plain).toBe(0)
      expect(table.older).toBe(0)
      expect(table.current).toBeGreaterThan(0)
      expect(table.with_backup).toBe(table.current)
    }
    const sum = stats.users.reduce((n, user) => n + user.total.rows, 0)
    expect(sum).toBe(stats.total.rows)
    const own = await userEncryptionStats(alice.id)
    expect(own.mode).toBe('shadow')
    expect(own.tables.drafts).toEqual({ rows: 2, plain: 0, current: 2, older: 0, with_backup: 2, restored_backup: 0, locked_with_backup: 0 })
  })

  it('a value sealed with an older key counts as older; a plain value in a sealed row makes it plain', async () => {
    await run('apply')
    await q("insert into user_data_keys (user_id, key_no, master_no, wrapped) select user_id, 2, master_no, wrapped from user_data_keys where user_id = $1 and key_no = 1", [alice.id])
    expect((await userEncryptionStats(alice.id)).tables.drafts).toMatchObject({ plain: 0, current: 0, older: 2 })
    await q("update drafts set title = 'plain-again' where id = (select id from drafts where user_id = $1 limit 1)", [alice.id])
    expect((await userEncryptionStats(alice.id)).tables.drafts.plain).toBeGreaterThan(0)
  })

  it('yes: no row keeps a backup', async () => {
    await setFlag(bob, 'yes')
    await run('apply')
    expect((await userEncryptionStats(bob.id)).total.with_backup).toBe(0)
    expect((await userEncryptionStats(bob.id)).mode).toBe('yes')
    expect((await backupsOf(alice)).drafts).toBe(2)
  })

  it('no draft text, key, backup or id of a draft is in any answer', async () => {
    await run('apply')
    const answers = JSON.stringify([await adminEncryptionStats(), await userEncryptionStats(alice.id)])
    for (const secret of [MARK, 'bob text', 'second post', 'xenc1', 'wrapped', 'plain_backup"', 'title']) expect(answers).not.toContain(secret)
  })
})

describe('review findings (#767)', () => {
  it('text that only starts with the sealed prefix is plain', async () => {
    await q("update drafts set title = 'xenc1:1:plain text' where id = (select id from drafts where user_id = $1 limit 1)", [alice.id])
    expect((await userEncryptionStats(alice.id)).tables.drafts).toMatchObject({ plain: 2, current: 0 })
  })

  it('an embed of only tabs and newlines is blank, like in the job', async () => {
    await run('apply')
    await q(`update drafts set posts = (select jsonb_agg(jsonb_set(p, '{embeddedTweet}', to_jsonb(E'\\t\\n'::text))) from jsonb_array_elements(posts) p) where user_id = $1`, [alice.id])
    expect((await userEncryptionStats(alice.id)).tables.drafts.plain).toBe(0)
  })

  it('the mode totals count every account, listed or not', async () => {
    await setFlag(bob, 'yes')
    const stats = await adminEncryptionStats()
    expect(stats.modes).toEqual({ shadow: 2, no: 0, yes: 1 })
  })
})

describe('locked drafts and their plain copy (#767)', () => {
  it('a plain copy kept for a locked draft is counted in locked_with_backup, for the user and the admin', async () => {
    await run('apply')
    const before = await userEncryptionStats(alice.id)
    expect(before.total.with_backup).toBeGreaterThan(0)
    // Locking a draft of a shadow account keeps its plain copy (server/routes/lock.js).
    await q('update drafts set locked = true where id = $1', [fixture.a1.id])
    const after = await userEncryptionStats(alice.id)
    expect(after.tables.drafts).toMatchObject({ rows: 1, with_backup: 1, locked_with_backup: 1 })
    expect(after.total.locked_with_backup).toBeGreaterThan(0)
    expect(after.total.with_backup + after.total.locked_with_backup).toBe(before.total.with_backup)
    const admin = await adminEncryptionStats()
    expect(admin.users.find((user) => user.login === 'alice').total.locked_with_backup).toBe(after.total.locked_with_backup)
    expect(admin.total.locked_with_backup).toBe(after.total.locked_with_backup)
  })

  it('a restored plain copy of a locked draft still counts: it is plain text on disk', async () => {
    await run('apply')
    await run('restore-plain')
    await q('update drafts set locked = true where id = $1', [fixture.a1.id])
    expect((await userEncryptionStats(alice.id)).tables.drafts.locked_with_backup).toBe(1)
  })

  it('a restored copy that still holds plain text is counted in restored_backup, not in with_backup', async () => {
    await run('apply')
    const sealed = (await q('select title, posts from drafts where id = $1', [fixture.a1.id])).rows[0]
    await run('restore-plain')
    // A normal save seals one draft again and leaves its restored copy where it was.
    await q('update drafts set title = $2, posts = $3::jsonb where id = $1', [fixture.a1.id, sealed.title, JSON.stringify(sealed.posts)])
    const stats = await userEncryptionStats(alice.id)
    expect(stats.tables.drafts).toMatchObject({ rows: 2, plain: 1, current: 1, with_backup: 0, restored_backup: 2 })
    expect(stats.total.restored_backup).toBeGreaterThan(0)
    expect((await adminEncryptionStats()).total.restored_backup).toBeGreaterThanOrEqual(stats.total.restored_backup)
  })

  it('a locked draft without a plain copy adds nothing', async () => {
    expect((await userEncryptionStats(carol.id)).total.locked_with_backup).toBe(0)
  })
})

describe('REST', () => {
  it('a user reads own counts; signed out gets 401; the admin route is 404 for a user', async () => {
    expect((await route(apiRequest('/api/encryption'))).status).toBe(401)
    const own = await route(apiRequest('/api/encryption', { cookie: await t.cookieFor(alice) }))
    expect(own.status).toBe(200)
    expect((await own.json()).tables.drafts.rows).toBe(2)
    expect((await route(apiRequest('/api/admin/encryption', { cookie: await t.cookieFor(alice), headers: HEADER }))).status).toBe(404)
  })

  it('the admin reads all accounts, sets another account, and the change is audited without content', async () => {
    const all = await asAdmin('/api/admin/encryption')
    expect(all.status).toBe(200)
    expect((await all.json()).users.length).toBeGreaterThanOrEqual(3)
    const set = await asAdmin(`/api/admin/users/${bob.id}/encryption`, { method: 'POST', body: { value: 'yes', confirm_login: 'bob' } })
    expect(set.status).toBe(200)
    expect((await set.json()).user).toMatchObject({ login: 'bob', mode: 'yes', changed: true })
    expect((await q("select ui_flags->>'encryption' as m from users where id = $1", [bob.id])).rows[0].m).toBe('yes')
    const audit = (await q("select * from admin_audit where action = 'set_user_encryption'")).rows
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ outcome: 'done', target_login: 'bob' })
    expect(audit[0].details).toMatchObject({ flag: 'encryption', from: 'shadow', to: 'yes' })
    expect(JSON.stringify(audit)).not.toContain(MARK)
    // The same value again changes nothing but still answers.
    expect((await (await asAdmin(`/api/admin/users/${bob.id}/encryption`, { method: 'POST', body: { value: 'yes', confirm_login: 'bob' } })).json()).user.changed).toBe(false)
  })

  it('refuses a bad value, a bad id and an unknown user; a normal user cannot set it', async () => {
    expect((await asAdmin(`/api/admin/users/${bob.id}/encryption`, { method: 'POST', body: { value: 'maybe', confirm_login: 'bob' } })).status).toBe(400)
    expect((await asAdmin('/api/admin/users/not-a-uuid/encryption', { method: 'POST', body: { value: 'no', confirm_login: 'x' } })).status).toBe(404)
    expect((await asAdmin('/api/admin/users/00000000-0000-0000-0000-000000000000/encryption', { method: 'POST', body: { value: 'no', confirm_login: 'x' } })).status).toBe(404)
    const normal = await route(apiRequest(`/api/admin/users/${bob.id}/encryption`, { method: 'POST', cookie: await t.cookieFor(alice), headers: HEADER, body: { value: 'no', confirm_login: 'bob' } }))
    expect(normal.status).toBe(404)
    expect((await q("select ui_flags->>'encryption' as m from users where id = $1", [bob.id])).rows[0].m).toBeNull()
  })
})

describe('confirm and limit (#767)', () => {
  const post = (body) => asAdmin(`/api/admin/users/${bob.id}/encryption`, { method: 'POST', body })
  beforeEach(() => q('delete from admin_audit'))
  const modeOfBob = async () => (await q("select ui_flags->>'encryption' as m from users where id = $1", [bob.id])).rows[0].m

  it('refuses a missing or wrong confirm_login and changes nothing', async () => {
    expect((await post({ value: 'yes' })).status).toBe(400)
    expect((await post({ value: 'yes', confirm_login: 'BOB' })).status).toBe(400)
    expect((await post({ value: 'yes', confirm_login: 'alice' })).status).toBe(400)
    expect(await modeOfBob()).toBeNull()
    expect((await q("select count(*)::int as n from admin_audit where action = 'set_user_encryption'")).rows[0].n).toBe(0)
  })

  it('stops at the hourly limit', async () => {
    const limit = ADMIN_LIMITS.encryption.perHour
    for (let i = 0; i < limit; i++) expect((await post({ value: i % 2 ? 'no' : 'shadow', confirm_login: 'bob' })).status).toBe(200)
    const refused = await post({ value: 'yes', confirm_login: 'bob' })
    expect(refused.status).toBe(429)
    expect(await modeOfBob()).not.toBe('yes')
  })
})

describe('MCP tools', () => {
  it('the admin tools call the REST routes', () => {
    const names = ADMIN_TOOLS.map((tool) => tool.name)
    expect(names).toContain('admin_encryption_stats')
    expect(names).toContain('admin_set_user_encryption')
    const tool = ADMIN_TOOLS.find((item) => item.name === 'admin_set_user_encryption')
    expect(tool.inputSchema.required).toContain('confirm_login')
  })

  it('admin_set_user_encryption needs confirm_login and is marked destructive', async () => {
    const tool = ADMIN_TOOLS.find((item) => item.name === 'admin_set_user_encryption')
    const sent = []
    const rest = async (...args) => sent.push(args)
    expect((await tool.run({ id: bob.id, value: 'yes' }, { rest })).status).toBe(400)
    await tool.run({ id: bob.id, value: 'yes', confirm_login: 'bob' }, { rest })
    expect(sent[0][2]).toEqual({ value: 'yes', confirm_login: 'bob' })
    const listed = listAdminTools().find((item) => item.name === 'admin_set_user_encryption')
    expect(listed.annotations.destructiveHint).toBe(true)
  })
})
