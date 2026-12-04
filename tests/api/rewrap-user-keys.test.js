// @vitest-environment node
// E273 task H13c (#756; design note #389, section 6.1): "Re-wrap user keys" after a new master key. Dry run changes
// nothing; apply moves every user key to the active master and every draft reads the same; a second apply is a no-op;
// a failed batch writes nothing and stops; admin only on REST and MCP; no key or wrapped key in any answer, audit row or log.
// Fake constant masters, set inside this test only.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://store.public.blob.vercel-storage.com/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false })),
  privateBlobExists: vi.fn(async () => false)
}))

// A hook inside wrapUserKey, to run something at a fixed point of a re-wrap (the third wrap is the first of batch 2).
const wrapHook = vi.hoisted(() => ({ at: 0, calls: 0, run: null }))
vi.mock('../../server/data-crypto.js', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    wrapUserKey: async (...args) => {
      if (wrapHook.run && ++wrapHook.calls === wrapHook.at) {
        const run = wrapHook.run
        wrapHook.run = null
        await run()
      }
      return real.wrapUserKey(...args)
    }
  }
})

import { route } from '../../server/router.js'
import { runAs } from '../../server/caller-context.js'
import { issuePair, resolveAccess } from '../../server/oauth/tokens.js'
import { ADMIN_TOOLS } from '../../server/mcp/admin-tools.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { rewrapUserKeys } from '../../server/admin/rewrap-keys.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const HEADER = { 'x-xt-admin': '1' }
const MASTER_1 = Buffer.alloc(32, 11).toString('base64') // fake, constant
const MASTER_2 = Buffer.alloc(32, 12).toString('base64') // fake, constant
const MARK = 'REWRAPMARK-qzv'

let db
let admin
let adminCookie
let users

const rewrap = (cookie, body, headers = HEADER) => route(apiRequest('/api/admin/data-keys/rewrap', { method: 'POST', cookie, headers, body }))
const status = async () => (await (await route(apiRequest('/api/admin/status', { cookie: adminCookie, headers: HEADER }))).json()).data_keys
const keyRows = async () => (await db.pg.query('select user_id, key_no, master_no, wrapped from user_data_keys order by user_id, key_no')).rows
const draftRows = async () => (await db.pg.query('select id, title, posts from drafts order by id')).rows
const auditRows = async () => (await db.pg.query("select outcome, details from admin_audit where action = 'rewrap_user_keys' order by created_at")).rows

/** Reads every user's draft through the API: the plain titles and texts, in user order. */
async function plainDrafts() {
  const out = []
  for (const user of users) {
    const res = await route(apiRequest(`/api/drafts/${user.draftId}`, { cookie: user.cookie }))
    expect(res.status).toBe(200)
    const { draft } = await res.json()
    out.push([draft.title, draft.posts.map((p) => p.text)])
  }
  return out
}

const useMasters = (...values) => {
  delete process.env.DRAFT_MASTER_KEY_1
  delete process.env.DRAFT_MASTER_KEY_2
  values.forEach((value, i) => {
    if (value) process.env[`DRAFT_MASTER_KEY_${i + 1}`] = value
  })
  resetSealingGate()
}

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  useMasters(MASTER_1)
  await db.reset()
  await db.pg.query('delete from data_key_masters')
  admin = await db.insertUser({ github_id: 960015, login: 'shaked' })
  adminCookie = await db.cookieFor(admin)
  users = []
  for (let i = 1; i <= 5; i++) {
    const user = await db.insertUser({ github_id: 100 + i, login: `user${i}` })
    const cookie = await db.cookieFor(user)
    const res = await route(apiRequest('/api/drafts', { method: 'POST', cookie, body: { title: `${MARK} ${i}`, posts: [{ id: 'a', text: `${MARK} שלום ${i}`, images: [] }] } }))
    expect(res.status).toBe(201)
    users.push({ ...user, cookie, draftId: (await res.json()).draft.id })
  }
  expect((await keyRows()).map((r) => r.master_no)).toEqual([1, 1, 1, 1, 1])
})

afterEach(() => {
  wrapHook.run = null
  useMasters()
  vi.restoreAllMocks()
})

describe('re-wrap user keys', () => {
  it('dry run counts and changes nothing; apply moves every key and every draft reads the same; a second apply is a no-op', async () => {
    const plainBefore = await plainDrafts()
    const draftsBefore = await draftRows()
    const keysBefore = await keyRows()
    useMasters(MASTER_1, MASTER_2)

    const dry = await rewrap(adminCookie, {})
    expect(dry.status).toBe(200)
    expect(await dry.json()).toMatchObject({ dry_run: true, active_master: 2, to_rewrap: 5, user_keys_by_master: { 1: 5 }, removable_masters: [] })
    expect(await keyRows()).toEqual(keysBefore)
    expect(await auditRows()).toHaveLength(0)

    const applied = await rewrap(adminCookie, { dry_run: false })
    expect(applied.status).toBe(200)
    expect(await applied.json()).toMatchObject({ dry_run: false, rewrapped: 5, batches: 1, failed: null, user_keys_by_master: { 2: 5 }, removable_masters: ['DRAFT_MASTER_KEY_1'] })
    const keysAfter = await keyRows()
    expect(keysAfter.map((r) => r.master_no)).toEqual([2, 2, 2, 2, 2])
    keysAfter.forEach((row, i) => expect(row.wrapped).not.toBe(keysBefore[i].wrapped))
    expect(await draftRows()).toEqual(draftsBefore) // no draft row is touched
    expect(await plainDrafts()).toEqual(plainBefore)

    const shown = await status()
    expect(shown.removable_masters).toEqual(['DRAFT_MASTER_KEY_1'])
    expect(shown.last_rewrap).toMatchObject({ outcome: 'done', details: { rewrapped: 5, active_master: 2 } })

    // The old master can now go: every draft still reads with master 2 alone.
    useMasters(undefined, MASTER_2)
    expect(await plainDrafts()).toEqual(plainBefore)

    const again = await rewrap(adminCookie, { dry_run: false })
    expect(await again.json()).toMatchObject({ rewrapped: 0, batches: 0, failed: null })
    expect(await keyRows()).toEqual(keysAfter)
  })

  it('a failed batch writes nothing of it and the run stops; a re-run after the fix finishes', async () => {
    useMasters(MASTER_1, MASTER_2)
    const before = await keyRows()
    // The fourth key in run order does not open: batch 1 (keys 1 and 2) is written, batch 2 (keys 3 and 4) is not, key 5 is not tried.
    const good = before[3].wrapped
    await db.pg.query('update user_data_keys set wrapped = $1 where user_id = $2', [`${good.slice(0, -4)}AAAA`, before[3].user_id])
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await rewrapUserKeys({ uid: admin.id, gh: 960015, login: 'shaked', surface: 'web' }, { dry_run: false }, { batchSize: 2 })
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toMatchObject({ rewrapped: 2, batches: 1, failed: 'User key 1 could not be opened', user_keys_by_master: { 1: 3, 2: 2 } })
    const after = await keyRows()
    expect(after.map((r) => r.master_no)).toEqual([2, 2, 1, 1, 1])
    expect(after.slice(2).map((r) => r.wrapped)).toEqual([before[2].wrapped, `${good.slice(0, -4)}AAAA`, before[4].wrapped])
    expect((await auditRows()).at(-1)).toMatchObject({ outcome: 'failed', details: { rewrapped: 2, batches: 1 } })
    expect(errors).toHaveBeenCalled()

    await db.pg.query('update user_data_keys set wrapped = $1 where user_id = $2', [good, before[3].user_id])
    const fixed = await rewrapUserKeys({ uid: admin.id, gh: 960015, login: 'shaked', surface: 'web' }, { dry_run: false }, { batchSize: 2 })
    expect(await fixed.json()).toMatchObject({ rewrapped: 3, failed: null })
    expect((await keyRows()).map((r) => r.master_no)).toEqual([2, 2, 2, 2, 2])
  })

  it('a database failure in the batch statement rolls it back and stops', async () => {
    useMasters(MASTER_1, MASTER_2)
    const before = await keyRows()
    await db.pg.query(`create function refuse_rewrap() returns trigger language plpgsql as $$ begin
      if new.user_id = '${before[4].user_id}' then raise exception 'forced'; end if; return new; end $$`)
    await db.pg.query('create trigger refuse_rewrap before update on user_data_keys for each row execute function refuse_rewrap()')
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await rewrapUserKeys({ uid: admin.id, gh: 960015, login: 'shaked', surface: 'web' }, { dry_run: false }, { batchSize: 3 })
      expect(res.status).toBe(500)
      expect(await res.json()).toMatchObject({ rewrapped: 3, batches: 1, failed: 'A database statement failed' })
      // The log names the database error class or code, never the message ('forced') or a value.
      const logged = errors.mock.calls.map((c) => c.map(String).join(' ')).join('\n')
      expect(logged).toMatch(/re-wrap stopped at batch 2: A database statement failed \((code [0-9A-Z]{5}|class \w+)\)/)
      expect(logged).not.toContain('forced')
      // Batch 2 (keys 4 and 5) failed on key 5: key 4 was rolled back with it.
      expect((await keyRows()).map((r) => r.master_no)).toEqual([2, 2, 2, 1, 1])
    } finally {
      await db.pg.query('drop trigger refuse_rewrap on user_data_keys')
      await db.pg.query('drop function refuse_rewrap()')
    }
  })

  it('two applies at once move each user key exactly once', async () => {
    useMasters(MASTER_1, MASTER_2)
    const plainBefore = await plainDrafts()
    const admin1 = { uid: admin.id, gh: 960015, login: 'shaked', surface: 'web' }
    const [a, b] = await Promise.all([
      rewrapUserKeys(admin1, { dry_run: false }, { batchSize: 2 }),
      rewrapUserKeys(admin1, { dry_run: false }, { batchSize: 2 })
    ])
    const [first, second] = [await a.json(), await b.json()]
    expect(first.failed).toBeNull()
    expect(second.failed).toBeNull()
    expect(first.rewrapped + second.rewrapped).toBe(5) // the old_master guard: a row moved by the other run is not counted again
    expect((await keyRows()).map((r) => r.master_no)).toEqual([2, 2, 2, 2, 2])
    expect(await plainDrafts()).toEqual(plainBefore)
  })

  it('a user key created while a re-wrap runs ends wrapped under the newest master', async () => {
    useMasters(MASTER_1, MASTER_2)
    // The new user's id sorts before every other, so after batch 1 the run's cursor is past it and the run can never
    // move it: its key is under master 2 only if it was made there.
    const late = await db.insertUser({ github_id: 777, login: 'latecomer' })
    const lateId = '00000000-0000-4000-8000-000000000001'
    await db.pg.query('update users set id = $1 where id = $2', [lateId, late.id])
    const lateCookie = await db.cookieFor({ ...late, id: lateId })
    let created = null
    wrapHook.at = 3 // the first wrap of batch 2: batch 1 is written, the run is mid-way
    wrapHook.calls = 0
    wrapHook.run = async () => {
      created = await route(apiRequest('/api/drafts', { method: 'POST', cookie: lateCookie, body: { title: `${MARK} late`, posts: [{ id: 'a', text: `${MARK} late`, images: [] }] } }))
    }
    const run = await rewrapUserKeys({ uid: admin.id, gh: 960015, login: 'shaked', surface: 'web' }, { dry_run: false }, { batchSize: 2 })
    expect(wrapHook.run).toBeNull() // the hook ran
    expect(created.status).toBe(201)
    expect(await run.json()).toMatchObject({ rewrapped: 5, failed: null })
    const rows = await keyRows()
    expect(rows).toHaveLength(6)
    expect(rows.find((r) => r.user_id === lateId).master_no).toBe(2)
    expect(rows.every((r) => r.master_no === 2)).toBe(true)
    const read = await route(apiRequest(`/api/drafts/${(await created.json()).draft.id}`, { cookie: lateCookie }))
    expect((await read.json()).draft.title).toBe(`${MARK} late`)
  })

  it('a wrong DRAFT_MASTER_KEY_2 refuses the re-wrap and writes nothing', async () => {
    useMasters(MASTER_1, MASTER_2)
    expect((await rewrap(adminCookie, {})).status).toBe(200) // stores the fingerprint of master 2
    const before = await keyRows()
    const auditBefore = await auditRows()
    useMasters(MASTER_1, Buffer.alloc(32, 98).toString('base64'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await rewrap(adminCookie, { dry_run: false })
    expect(res.status).toBe(503)
    expect((await res.json()).error).toContain('DRAFT_MASTER_KEY_2 does not match')
    expect(await keyRows()).toEqual(before)
    expect(await auditRows()).toEqual(auditBefore)
  })

  it('drafts of users whose keys sit under masters 1 and 2 both read as plain text', async () => {
    useMasters(MASTER_1, MASTER_2)
    const newer = []
    for (const i of [1, 2]) {
      const user = await db.insertUser({ github_id: 900 + i, login: `newer${i}` })
      const cookie = await db.cookieFor(user)
      const res = await route(apiRequest('/api/drafts', { method: 'POST', cookie, body: { title: `${MARK} new ${i}`, posts: [{ id: 'a', text: `${MARK} new ${i}`, images: [] }] } }))
      expect(res.status).toBe(201)
      newer.push({ ...user, cookie, draftId: (await res.json()).draft.id })
    }
    expect((await keyRows()).map((r) => r.master_no).sort()).toEqual([1, 1, 1, 1, 1, 2, 2]) // split: no re-wrap has run
    users.push(...newer)
    const plain = await plainDrafts()
    expect(plain.map(([title]) => title)).toEqual([1, 2, 3, 4, 5].map((i) => `${MARK} ${i}`).concat([`${MARK} new 1`, `${MARK} new 2`]))
  })

  it('refuses with no master, and when a master value does not match the stored fingerprint', async () => {
    useMasters()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    // Sealing is on in this database (cutover): no master fails closed.
    expect((await rewrap(adminCookie, { dry_run: false })).status).toBe(503)
    useMasters(Buffer.alloc(32, 99).toString('base64'))
    const wrong = await rewrap(adminCookie, { dry_run: false })
    expect(wrong.status).toBe(503)
    expect((await wrong.json()).error).toContain('DRAFT_MASTER_KEY_1 does not match')
    expect((await rewrap(adminCookie, { dry_run: 'no' })).status).toBe(400)
    expect((await keyRows()).map((r) => r.master_no)).toEqual([1, 1, 1, 1, 1])
  })

  it('admin only: a normal user and a normal MCP connection are refused; the admin tool runs the same route', async () => {
    useMasters(MASTER_1, MASTER_2)
    expect((await rewrap(users[0].cookie, { dry_run: false })).status).toBe(404)
    expect((await rewrap(undefined, { dry_run: false })).status).toBe(404)
    expect((await rewrap(adminCookie, { dry_run: false }, {})).status).toBe(404) // no admin browser header

    await db.pg.query("insert into oauth_clients (client_id, kind, client_name, redirect_uris) values ('xtc_rewrap', 'registered', 'Rewrap test', $1) on conflict do nothing", [['https://claude.ai/api/mcp/auth_callback']])
    const grant = async (user, adminUntil) => {
      const { rows } = await db.pg.query(
        `insert into oauth_grants (user_id, client_id, scope, resource, admin_until) values ($1, 'xtc_rewrap', 'drafts', $2, ${adminUntil ? "now() + interval '1 day'" : 'null'}) returning id`,
        [user.id, MCP]
      )
      return resolveAccess((await issuePair(rows[0].id)).access_token, MCP)
    }
    const normal = await grant(users[0], false)
    const asNormal = await runAs({ ...normal, adminTool: 'admin_rewrap_user_keys' }, () =>
      route(new Request(`${APP_URL}/api/admin/data-keys/rewrap`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"dry_run":false}' })))
    expect(asNormal.status).toBe(404)
    expect((await keyRows()).every((r) => r.master_no === 1)).toBe(true)

    const caller = await grant(admin, true)
    const rest = (name) => (method, path, body) =>
      runAs({ ...caller, adminTool: name }, () =>
        route(new Request(`${APP_URL}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })))
    const tool = ADMIN_TOOLS.find((t) => t.name === 'admin_rewrap_user_keys')
    const dry = await tool.run({}, { rest: rest(tool.name) })
    expect(await dry.json()).toMatchObject({ dry_run: true, to_rewrap: 5 })
    expect((await rest('admin_stats')('POST', '/admin/data-keys/rewrap', { dry_run: false })).status).toBe(404) // another tool's route
    const applied = await tool.run({ dry_run: false }, { rest: rest(tool.name) })
    expect(await applied.json()).toMatchObject({ rewrapped: 5 })
    expect((await auditRows()).at(-1).details.surface).toBe('mcp')
  })

  it('no master value, user key or wrapped key in any answer, audit row or log line', async () => {
    useMasters(MASTER_1, MASTER_2)
    const wrappedBefore = (await keyRows()).map((r) => r.wrapped)
    const lines = []
    for (const method of ['log', 'warn', 'error', 'info']) vi.spyOn(console, method).mockImplementation((...args) => lines.push(args.map(String).join(' ')))
    const answers = [await (await rewrap(adminCookie, {})).text(), await (await rewrap(adminCookie, { dry_run: false })).text(), JSON.stringify(await status())]
    const wrappedAfter = (await keyRows()).map((r) => r.wrapped)
    const audit = JSON.stringify(await auditRows())
    const secrets = [MASTER_1, MASTER_2, Buffer.alloc(32, 11).toString('hex'), Buffer.alloc(32, 12).toString('base64url'), ...wrappedBefore, ...wrappedAfter]
    for (const text of [...answers, audit, ...lines]) {
      for (const secret of secrets) expect(text.includes(secret)).toBe(false)
      expect(text.includes(MARK)).toBe(false)
    }
  })
})
