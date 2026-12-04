// @vitest-environment node
// #771: the encrypt-drafts job inside the app (POST /api/admin/encryption/job and admin_encrypt_drafts). One bounded step per
// call; the same counts as the CLI; apply and restore-plain need the admin's typed login and an hourly limit; one audit row per
// write call with counts only; non-admins get 404. Setup in helpers/encrypt-drafts.js; fake data and a constant fake master only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({ putBlob: vi.fn(), deleteBlobUrls: vi.fn(async () => {}), listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false })) }))

import { route } from '../../server/router.js'
import { runAs } from '../../server/caller-context.js'
import { issuePair, resolveAccess } from '../../server/oauth/tokens.js'
import { ADMIN_TOOLS, listAdminTools } from '../../server/mcp/admin-tools.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { ADMIN_LIMITS } from '../../server/admin/limits.js'
import { APP_URL, apiRequest } from './helpers/db.js'
import { ENV, MARK, MASTER_BYTES, alice, bob, dump, fixture, q, run, t, useEncryptSetup } from './helpers/encrypt-drafts.js'

useEncryptSetup()

const MCP = `${APP_URL}/api/mcp`
const HEADER = { 'x-xt-admin': '1' }
let admin
let adminCookie

beforeEach(async () => {
  process.env.DRAFT_MASTER_KEY_1 = ENV.DRAFT_MASTER_KEY_1
  resetSealingGate()
  await q('delete from admin_audit')
  admin = await t.insertUser({ github_id: 960015, login: 'shaked' })
  adminCookie = await t.cookieFor(admin)
})

afterEach(() => {
  delete process.env.DRAFT_MASTER_KEY_1
  resetSealingGate()
  vi.restoreAllMocks()
})

const step = (body, cookie = adminCookie, headers = HEADER) => route(apiRequest('/api/admin/encryption/job', { method: 'POST', cookie, headers, body }))
const auditRows = async () => (await q("select outcome, details from admin_audit where action = 'encrypt_drafts' order by created_at, id")).rows

/** Every step of one mode from offset 0 until no work is left; resolves to the answers. */
async function walk(body) {
  const answers = []
  let offset = 0
  for (let n = 0; n < 20; n++) {
    const res = await step({ ...body, offset })
    expect(res.status).toBe(200)
    const answer = await res.json()
    answers.push(answer)
    if (!answer.work_left) return answers
    offset = answer.next_offset
  }
  throw new Error('the walk did not end')
}

const sum = (answers, table, key) => answers.reduce((n, a) => n + (a.tables[table][key] ?? 0), 0)

describe('the encrypt-drafts job in the app', () => {
  it('dry run is the default, writes nothing, and gives the same counts as the CLI', async () => {
    const before = await dump(true)
    const one = await (await step({})).json()
    expect(one).toMatchObject({ mode: 'dry-run', batch_size: 100, offset: 0, next_offset: 4, unlocked_drafts: 4, work_left: false })
    const cli = await run('dry-run')
    expect(one.tables).toEqual(cli.tables)
    // Steps of 1 draft: each equals the CLI's one-batch run from there; together they equal the whole CLI dry run.
    const steps = await walk({ mode: 'dry-run', batch: 1 })
    expect(steps).toHaveLength(4)
    expect(steps[0].tables).toEqual((await run('dry-run', { batch: 1, maxBatches: 1 })).tables)
    for (const key of ['rows', 'plain', 'current', 'older', 'rows_to_change']) expect(sum(steps, 'drafts', key)).toBe(cli.tables.drafts[key])
    expect(await dump(true)).toEqual(before)
    expect(await auditRows()).toEqual([])
  })

  it('apply needs your typed login; then steps seal everything, verify is clean, and each call writes one audit row of counts', async () => {
    const before = await dump(true)
    expect((await step({ mode: 'apply' })).status).toBe(400)
    const wrong = await step({ mode: 'apply', confirm_login: 'alice' })
    expect(wrong.status).toBe(400)
    expect((await wrong.json()).error).toMatch(/confirm_login does not match/)
    expect(await dump(true)).toEqual(before)

    const lines = []
    for (const method of ['log', 'warn', 'error', 'info']) vi.spyOn(console, method).mockImplementation((...args) => lines.push(args.map(String).join(' ')))
    const applied = await walk({ mode: 'apply', batch: 2, confirm_login: 'shaked' })
    expect(applied.map((a) => a.stopped)).toEqual(applied.map(() => null))
    const after = await run('dry-run')
    expect(after.tables.drafts.plain + after.tables.draft_revisions.plain + after.tables.draft_post_versions.plain).toBe(0)
    const verified = await walk({ mode: 'verify' })
    expect(sum(verified, 'drafts', 'failed_to_open')).toBe(0)
    expect(sum(verified, 'drafts', 'opened_ok')).toBeGreaterThan(0)

    const audit = await auditRows()
    expect(audit).toHaveLength(applied.length)
    expect(audit.every((row) => row.outcome === 'done' && row.details.mode === 'apply' && row.details.surface === 'web')).toBe(true)
    expect(audit[0].details.tables.drafts.plain).toBeGreaterThan(0)

    // Counts only: no draft text, key, id of another user or backup content in answers, audit rows or logs.
    const answers = JSON.stringify([applied, verified])
    const secrets = [MARK, 'bob text', 'שרשור', ENV.DRAFT_MASTER_KEY_1, MASTER_BYTES.toString('hex'), alice.id, bob.id, fixture.a1.id]
    for (const text of [answers, JSON.stringify(audit), ...lines]) for (const secret of secrets) expect(text.includes(secret)).toBe(false)
  })

  it('restore-plain needs your typed login and writes the backups back', async () => {
    const before = await dump()
    await walk({ mode: 'apply', confirm_login: 'shaked' })
    expect(await dump()).not.toEqual(before)
    expect((await step({ mode: 'restore-plain' })).status).toBe(400)
    const restored = await walk({ mode: 'restore_plain', confirm_login: 'shaked' })
    expect(sum(restored, 'drafts', 'restored')).toBe(4)
    expect(await dump()).toEqual(before)
    expect((await auditRows()).map((row) => row.details.mode)).toEqual(['apply', 'restore-plain'])
  })

  it('apply refuses past the hourly limit, and bad input is a 400', async () => {
    for (let i = 0; i < ADMIN_LIMITS.encryptJob.perHour; i++) {
      await q("insert into admin_audit (actor_user_id, actor_github_id, actor_login, action, outcome, details) values ($1, 960015, 'shaked', 'encrypt_drafts', 'done', '{}')", [admin.id])
    }
    expect((await step({ mode: 'apply', confirm_login: 'shaked' })).status).toBe(429)
    expect((await step({})).status).toBe(200) // a dry run is not limited
    expect((await step({ batch: 101 })).status).toBe(400)
    expect((await step({ offset: -1 })).status).toBe(400)
    expect((await step({ mode: 'seal-all' })).status).toBe(400)
  })

  it('failed steps count toward the hourly limit too', async () => {
    await q(
      "insert into admin_audit (actor_user_id, actor_github_id, actor_login, action, outcome, details) select $1, 960015, 'shaked', 'encrypt_drafts', 'failed', '{}' from generate_series(1, $2)",
      [admin.id, ADMIN_LIMITS.encryptJob.perHour]
    )
    expect((await step({ mode: 'restore-plain', confirm_login: 'shaked' })).status).toBe(429)
  })

  it('a failed step is audited as failed and names a variable, never a value', async () => {
    delete process.env.DRAFT_MASTER_KEY_1
    resetSealingGate()
    const res = await step({ mode: 'apply', confirm_login: 'shaked' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/DRAFT_MASTER_KEY_1 is not set/)
    expect((await auditRows()).map((row) => row.outcome)).toEqual(['failed'])
  })

  it('admin only: 404 for a normal user, no admin header, and a normal MCP connection; the admin tool is destructive and runs the route', async () => {
    const before = await dump(true)
    const normalCookie = await t.cookieFor(alice)
    expect((await step({ mode: 'apply', confirm_login: 'alice' }, normalCookie)).status).toBe(404)
    expect((await step({}, normalCookie)).status).toBe(404)
    expect((await step({}, null)).status).toBe(404)
    expect((await step({}, adminCookie, {})).status).toBe(404)

    await q("insert into oauth_clients (client_id, kind, client_name, redirect_uris) values ('xtc_encjob', 'registered', 'Encrypt job test', $1) on conflict do nothing", [['https://claude.ai/api/mcp/auth_callback']])
    const grant = async (user, elevated) => {
      const { rows } = await q(
        `insert into oauth_grants (user_id, client_id, scope, resource, admin_until) values ($1, 'xtc_encjob', 'drafts', $2, ${elevated ? "now() + interval '1 day'" : 'null'}) returning id`,
        [user.id, MCP]
      )
      return resolveAccess((await issuePair(rows[0].id)).access_token, MCP)
    }
    const rest = (caller, name) => (method, path, body) =>
      runAs({ ...caller, adminTool: name }, () => route(new Request(`${APP_URL}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })))
    const tool = ADMIN_TOOLS.find((item) => item.name === 'admin_encrypt_drafts')
    const normal = await grant(alice, false)
    expect((await tool.run({ mode: 'apply', confirm_login: 'alice' }, { rest: rest(normal, tool.name) })).status).toBe(404)
    expect(await dump(true)).toEqual(before)

    expect(listAdminTools().find((item) => item.name === 'admin_encrypt_drafts').annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false })
    const caller = await grant(admin, true)
    const dry = await tool.run({}, { rest: rest(caller, tool.name) })
    expect(await dry.json()).toMatchObject({ mode: 'dry-run', work_left: false })
    const applied = await tool.run({ mode: 'apply', confirm_login: 'shaked' }, { rest: rest(caller, tool.name) })
    expect(await applied.json()).toMatchObject({ mode: 'apply', stopped: null })
    expect((await auditRows()).at(-1).details.surface).toBe('mcp')
  })
})
