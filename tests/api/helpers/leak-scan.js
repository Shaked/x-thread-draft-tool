// The shared part of the two plaintext leak scans (plaintext-leak-scan.test.js and plaintext-leak-scan-locked.test.js): the fake
// users, the calls that keep every answer and log line, the sweep over every admin route and tool, and the table scan.
// Two files, because one file with both seeds ran close to the time budget of a test file (scripts/test-budget.mjs).
// A test file mocks server/blob.js (and server/remote-image.js when it adds images from a URL) itself: vi.mock works only there.
import { randomBytes } from 'node:crypto'
import { format } from 'node:util'
import { expect, vi } from 'vitest'
import { ROUTES, route } from '../../../server/router.js'
import { setQueryImpl } from '../../../server/db.js'
import { flushMetrics } from '../../../server/metrics/record.js'
import { runAs } from '../../../server/caller-context.js'
import { issuePair, resolveAccess } from '../../../server/oauth/tokens.js'
import { ADMIN_REST_ROUTES, ADMIN_TOOLS } from '../../../server/mcp/admin-tools.js'
import { resetSealingGate } from '../../../server/data-keys.js'
import { APP_URL, apiRequest, setupTestDb } from './db.js'

// H13b (#389): a fake, constant master key, set for the leak scans only. Every draft written through the app is sealed with it,
// so no table may hold a piece of a marker: the draft and revision tables hold `xenc1:` values instead.
const TEST_MASTER = Buffer.alloc(32, 13).toString('base64')

const MCP = `${APP_URL}/api/mcp`
const MODERN = '2026-07-28'
const NIL = '00000000-0000-0000-0000-000000000000'
const ADMIN_GITHUB_ID = 960015
const FUTURE = new Date(Date.now() + 24 * 60 * 60 * 1000)
export const ADMIN_WEB = { 'x-xt-admin': '1' }

// 8 random letters from g to v: never a hex digit, so no 6-character piece can match the SHA-256 hex keys that the
// revision tables and other tables hold by chance (a hex-only piece did on CI, #394).
export const randomTag = () => Array.from(randomBytes(8), (byte) => String.fromCharCode(103 + (byte % 16))).join('')

/** A scan for the markers: takes (where, text) pairs and returns one line for each 6-character piece of a marker it finds. */
export function scanFor(...markers) {
  const pieces = markers.flatMap((marker) => Array.from({ length: marker.length - 5 }, (_, i) => marker.slice(i, i + 6)))
  return (entries) => entries.flatMap(([where, text]) => pieces.filter((piece) => text.includes(piece)).map((piece) => `${where}: "${piece}"`))
}

/** Every byte field as text, so a marker stored as bytes is found too. */
export const asText = (_key, value) => (value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : value)

// What the server sends to PostHog is scanned with the log lines. A fake address and a fake fetch: no scan reaches the real project.
const POSTHOG = 'https://posthog.test'
export const isPosthogReport = (line) => line.startsWith(POSTHOG)
async function fakePosthog() {
  vi.doMock('../../../server/generated/posthog.js', () => ({ default: { host: POSTHOG, key: 'fake' } }))
  await import('../../../server/generated/posthog.js') // The first calls run together: without this they miss the mock.
  const realFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (url, init) => {
    if (!String(url).startsWith(POSTHOG)) return realFetch(url, init)
    captured.push(`${url} ${JSON.stringify(init.headers)} ${init.body}`)
    return new Response('{}')
  })
}

let db
// Request metrics and error events are off in the API suite; the leak scans turn both on and restore them.
const savedEnv = { METRICS_DISABLED: process.env.METRICS_DISABLED, VERCEL_ENV: process.env.VERCEL_ENV, DRAFT_MASTER_KEY_1: process.env.DRAFT_MASTER_KEY_1 }
export const captured = []
export const seen = [] // [where, text] for every answer the test receives; text starts with the status code
const spies = ['log', 'warn', 'error'].map((level) =>
  vi.spyOn(console, level).mockImplementation((...args) => {
    captured.push(format(...args))
  })
)

export async function answerOf(res) {
  const headers = [...res.headers].map(([key, value]) => `${key}: ${value}`).join('\n')
  return `${res.status}\n${headers}\n${await res.text()}`
}

export const statusOf = (text) => Number(text.slice(0, 3))

/** Sends one REST request and keeps its answer under `where`. Returns the Response. */
export async function rest(where, { method = 'GET', path, body, cookie, headers } = {}) {
  const res = await route(apiRequest(`/api${path}`, { method, body, cookie, headers }))
  seen.push([where, await answerOf(res.clone())])
  return res
}

export async function mcpCall(where, bearer, method, params = {}) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${bearer}`,
    'mcp-protocol-version': MODERN,
    'mcp-method': method
  }
  if (method === 'tools/call') headers['mcp-name'] = params.name
  const body = { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } } }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) }))
  seen.push([where, await answerOf(res.clone())])
  return res
}

/** A grant for the MCP server, with its own client row. Returns the bearer token. */
export async function mcpTokenFor(user, clientId, { adminUntil = null } = {}) {
  await db.pg.query(
    "insert into oauth_clients (client_id, kind, client_name, redirect_uris) values ($1, 'registered', 'Leak scan test', '{}')",
    [clientId]
  )
  const { rows } = await db.pg.query(
    'insert into oauth_grants (user_id, client_id, scope, resource, admin_until) values ($1, $2, $3, $4, $5) returning id',
    [user.id, clientId, 'drafts', MCP, adminUntil]
  )
  return (await issuePair(rows[0].id)).access_token
}

/** The caller of an elevated admin grant, for the admin tool REST routes (the guard needs adminTool set). */
async function elevatedAdmin(admin) {
  const token = await mcpTokenFor(admin, 'xtc_leak_scan_admin', { adminUntil: FUTURE })
  return { token, caller: await resolveAccess(token, MCP) }
}

const adminToolRest = (caller, toolName, method, path, body) =>
  runAs({ ...caller, adminTool: toolName }, () => rest(`admin REST ${method} ${path}`, { method, path: `${path}`, body, headers: ADMIN_WEB, cookie: undefined }))

export const hits = new Set() // "METHOD /path" of every route the test called, as the router names them

// Query strings some admin reads need: the metrics series names a metric.
const QUERY_FOR = { 'GET /admin/metrics/series': '?name=requests' }

const isAdminRoute = (entry) => entry.path === '/admin' || entry.path.startsWith('/admin/')
export const adminKeys = ROUTES.filter(isAdminRoute).map((entry) => `${entry.method} ${entry.path}`)

/**
 * The fake database with sealing, marks, metrics and error events on, three fake users and the admin's tokens. `onQuery(text, params)` sees
 * every query before it runs, and may throw to make it fail.
 */
export async function startLeakScan({ onQuery }) {
  db = await setupTestDb()
  process.env.METRICS_DISABLED = '0'
  process.env.VERCEL_ENV = 'production'
  process.env.DRAFT_MASTER_KEY_1 = TEST_MASTER
  resetSealingGate()
  await fakePosthog()
  // Same SQL path as setupTestDb.
  setQueryImpl(async (text, params = []) => {
    onQuery(text, params)
    const result = await db.pg.query(text, params)
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
  })
  // Marks on for everyone: the draft list then has its mark counts, and a lock removes marks.
  await db.pg.query("insert into feature_flags (name, audience, value) values ('marks', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
  const admin = await db.insertUser({ github_id: ADMIN_GITHUB_ID, login: 'shaked', name: 'Owner' })
  const alice = await db.insertUser({ github_id: 1, login: 'alice', name: 'Alice Example' })
  const bob = await db.insertUser({ github_id: 2, login: 'bob', name: 'Bob Example' })
  return {
    db,
    admin,
    alice,
    bob,
    aliceCookie: await db.cookieFor(alice),
    bobCookie: await db.cookieFor(bob),
    adminCookie: await db.cookieFor(admin),
    adminMcp: await mcpTokenFor(admin, 'xtc_leak_scan_admin_mcp', { adminUntil: FUTURE }),
    adminCaller: (await elevatedAdmin(admin)).caller
  }
}

/** Restores the console and the environment. */
export function stopLeakScan() {
  for (const spy of spies) spy.mockRestore()
  vi.unstubAllGlobals()
  vi.doUnmock('../../../server/generated/posthog.js')
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  resetSealingGate()
}

/** Starts "view as" for alice on the website. Returns the cookie of the viewing admin. */
export async function startViewAs({ adminCookie, alice }) {
  const viewAs = await rest('admin REST view-as start', {
    method: 'POST',
    path: '/admin/view-as',
    cookie: adminCookie,
    headers: ADMIN_WEB,
    body: { user_id: alice.id, reason: 'leak scan fake reason' }
  })
  hits.add('POST /admin/view-as')
  expect(viewAs.status, 'view-as starts for the fake user').toBe(200)
  return `${adminCookie}; ${viewAs.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')}`
}

/** Calls every admin route and tool as the admin, then waits for the metrics. Call it last, so its answers can hold what was written before. */
export async function adminSweep(world) {
  // Every admin REST route the router has, called once through the website surface as the admin. GET of one user
  // uses alice's id; a route that changes a user or a flag gets the nil id (no user, no change); metrics series names a metric (requests).
  const bodyFor = { 'POST /admin/flags': {}, 'POST /admin/users/:id/suspend': {}, 'POST /admin/users/:id/unsuspend': {}, 'POST /admin/users/:id/delete': {} }
  for (const entry of ROUTES.filter(isAdminRoute)) {
    const key = `${entry.method} ${entry.path}`
    if (hits.has(key)) continue // the view-as start, above
    const id = entry.method === 'GET' ? world.alice.id : NIL
    const path = entry.path.replace(':id', id) + (QUERY_FOR[key] ?? '')
    const res = await rest(`admin REST ${entry.method} ${path}`, { method: entry.method, path, cookie: world.adminCookie, headers: ADMIN_WEB, body: bodyFor[key] })
    // The router's own "Not found" means the call never reached a handler: that is not coverage.
    if (res.status === 404 && seen.at(-1)[1].includes('"Not found"')) throw new Error(`${key} fell through to the router's 404`)
    hits.add(key)
  }

  // The same admin reads through the tool guard (adminTool set), for every admin tool REST mapping.
  for (const [toolName, keys] of Object.entries(ADMIN_REST_ROUTES)) {
    for (const key of keys) {
      const method = key.split(' ')[0]
      const pattern = key.slice(key.indexOf(' ') + 1)
      const path = pattern.replace(NIL, method === 'GET' ? world.alice.id : NIL) + (QUERY_FOR[key] ?? '')
      await adminToolRest(world.adminCaller, toolName, method, path, method === 'GET' ? undefined : {})
    }
  }

  // Every admin MCP tool, as the admin. The three that change a user get the nil id; metrics series names a metric (requests).
  for (const tool of ADMIN_TOOLS) {
    const args =
      tool.name === 'admin_get_user'
        ? { id: world.alice.id }
        : ['admin_suspend_user', 'admin_unsuspend_user', 'admin_delete_user'].includes(tool.name)
          ? { id: NIL }
          : tool.name === 'admin_metrics_series'
            ? { name: 'requests' }
            : {}
    await mcpCall(`admin MCP ${tool.name}`, world.adminMcp, 'tools/call', { name: tool.name, arguments: args })
  }

  // Metrics are written in the background: wait for them, so the table scan and the admin answers see them.
  await flushMetrics()
}

/** A private-drafts key record (#393) with the marker in each wrap and the salt. */
export function keyRecord(marker) {
  const fill = (n) => (marker + 'P'.repeat(n)).slice(0, n)
  return {
    public_key: { kty: 'EC', crv: 'P-256', x: 'A'.repeat(43), y: 'B'.repeat(43) },
    wrapped_private: `${marker}${fill(100)}`,
    wrapped_private_recovery: `${marker}${fill(100)}`,
    salt: fill(22),
    iterations: 600000
  }
}

/** Every table of the database as a (where, text) pair. */
export async function tableTexts() {
  const { rows: tables } = await db.pg.query("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name")
  expect(tables.length).toBeGreaterThan(1)
  const texts = []
  for (const { table_name: name } of tables) {
    const { rows } = await db.pg.query(`select * from "${name}"`)
    texts.push([`table ${name}`, JSON.stringify(rows, asText)])
  }
  return texts
}
