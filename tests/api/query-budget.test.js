// @vitest-environment node
// Query budget and request timing (plan P1, docs/plans/performance.md section 5 P1). `q` is the
// number of SQL round trips of one request, read from the server-timing header. Later tasks lower
// these numbers on purpose; raising one needs an Opus APPROVE and a reason in the pull request.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const waited = []
vi.mock('@vercel/functions', async (importOriginal) => ({ ...(await importOriginal()), waitUntil: (promise) => waited.push(promise) }))

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://store.public.blob.vercel-storage.com/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {})
}))

import { route } from '../../server/router.js'
import { sealViewAs } from '../../server/admin/view-as.js'
import { decodeJwt } from 'jose'
import { issuePair } from '../../server/oauth/tokens.js'
import { createApiToken } from '../../server/tokens.js'
import { measured } from '../../server/perf.js'
import { resetShareViewCleanupClock, scheduleShareViewCleanup } from '../../server/share/retention.js'
import { recordShareView } from '../../server/share/views.js'
import { setQueryImpl, transaction } from '../../server/db.js'
import { resetSealingGate, sealingGate } from '../../server/data-keys.js'
import { APP_URL, apiRequest, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const MODERN = '2026-07-28'
const IMAGE_HOST = 'https://store.public.blob.vercel-storage.com'

let db
let alice
let cookie
let oauthToken
let apiToken
let draft

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  await db.pg.query(
    "insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing"
  )
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  cookie = await db.cookieFor(alice)
  const { rows } = await db.pg.query(
    "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id",
    [alice.id, MCP]
  )
  oauthToken = (await issuePair(rows[0].id)).access_token
  apiToken = (await createApiToken(alice.id, { name: 'budget' })).token
  // One draft of 10 posts; post p2 carries one image under the caller's drafts/<uid>/ prefix.
  const posts = Array.from({ length: 10 }, (_, i) => ({
    id: `p${i + 1}`,
    text: `Post ${i + 1} about the budget test`,
    images: [],
    embeddedTweet: null
  }))
  draft = await db.insertDraft(alice.id, { title: 'Budget', posts })
  const withImage = posts.map((p) =>
    p.id === 'p2' ? { ...p, images: [{ url: `${IMAGE_HOST}/drafts/${alice.id}/${draft.id}/x.png` }] } : p
  )
  await db.pg.query('update drafts set posts = $1::jsonb where id = $2', [JSON.stringify(withImage), draft.id])
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** A JSON-RPC request in the 2025-06-18 form (no _meta, no Mcp-* headers). */
function legacy(message) {
  return new Request(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${oauthToken}` },
    body: JSON.stringify({ jsonrpc: '2.0', ...message })
  })
}

/** A tools/call in the 2026-07-28 form, as tests/api/mcp-five-requests.test.js sends it. */
function toolCall(name, args = {}) {
  return new Request(MCP, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${oauthToken}`,
      'mcp-protocol-version': MODERN,
      'mcp-method': 'tools/call',
      'mcp-name': name
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } }
    })
  })
}

/** Runs one request and returns its q from the server-timing header, checking the header and one [perf] line. */
async function roundTrips(spy, request) {
  const before = spy.mock.calls.length
  const res = await route(request)
  const header = res.headers.get('server-timing') ?? ''
  expect(header).toMatch(/total;dur=[\d.]+/)
  expect(header).toMatch(/cold;desc="[01]"/)
  const perf = spy.mock.calls.slice(before).filter(([line]) => String(line).startsWith('[perf] '))
  expect(perf).toHaveLength(1)
  // No credential of any kind reaches a [perf] line.
  for (const secret of [oauthToken, apiToken, 'Bearer', 'xt_', 'xta_', 'cookie']) {
    expect(String(perf[0][0])).not.toContain(secret)
  }
  const q = header.match(/q;desc="(\d+)"/)
  return Number(q[1])
}

function spyPerf() {
  return vi.spyOn(console, 'log').mockImplementation(() => {})
}

/** Sends every statement to the PGlite test database; with `seen`, also keeps each statement's rows. */
function useDbQueries(seen = null) {
  setQueryImpl(async (text, params = []) => {
    const result = await db.pg.query(text, params)
    if (seen) seen.push(result.rows)
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
  })
}

describe('query budget per flow (plan section 3.2)', () => {
  it('MCP initialize: 1', async () => {
    const spy = spyPerf()
    const q = await roundTrips(spy, legacy({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }))
    expect(q).toBe(1)
  })

  it('GET /writing-rules, GET /drafts/:id/rule-check and POST /writing-rules/check: 2 each (session, then all that is read in one)', async () => {
    await db.pg.query("insert into feature_flags (name, audience, value) values ('writing_rules', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
    await db.pg.query("insert into writing_rules (user_id, body) select $1, $2 from generate_series(1, 5)", [alice.id, '{"title":"a","examples":[]}'])
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest('/api/writing-rules', { cookie }))).toBe(2)
    await db.pg.query("delete from writing_rules")
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}/rule-check`, { cookie }))).toBe(2)
    expect(await roundTrips(spy, apiRequest('/api/writing-rules/check', { method: 'POST', cookie, body: { posts: ['a'] } }))).toBe(2)
    await db.pg.query("delete from feature_flags where name = 'writing_rules'")
  })

  it('MCP tools/list: 1', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, legacy({ id: 2, method: 'tools/list' }))).toBe(1)
  })

  it('MCP list_drafts: 2', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('list_drafts', { published: false }))).toBe(2)
  })

  it('MCP get_draft: 2', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('get_draft', { id: draft.id }))).toBe(2)
  })

  // docs/plans/draft-marks.md Task 3. The existing cases stay as they are: a draft with no marks costs what it did (get_draft 2, update_post 2).
  it('MCP get_draft on a draft with marks: 3 (the token check, the draft, and the marks route)', async () => {
    await db.pg.query("insert into feature_flags (name, audience, value) values ('marks', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
    await db.pg.query("insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, 'p1', 'hebrew', 0, 4, 'Post')", [draft.id, alice.id])
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('get_draft', { id: draft.id }))).toBe(3)
  })

  it('MCP update_post with resolve_marks: 3 (the token check, the write, and the resolve); with only resolve_marks: 2', async () => {
    const { rows } = await db.pg.query("insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, 'p1', 'hebrew', 0, 4, 'Post'), ($1, $2, 'p2', 'hebrew', 0, 4, 'Post') returning id", [draft.id, alice.id])
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('update_post', { id: draft.id, post_id: 'p1', text: 'Edited', resolve_marks: [rows[0].id] }))).toBe(3)
    expect(await roundTrips(spy, toolCall('update_post', { id: draft.id, post_id: 'p1', resolve_marks: [rows[1].id] }))).toBe(2)
  })

  it('MCP add_post: 3', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('add_post', { id: draft.id, text: 'A new post' }))).toBe(3)
  })

  it('MCP update_post: 2', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('update_post', { id: draft.id, post_id: 'p3', text: 'Edited' }))).toBe(2)
  })

  it('MCP move_post: 3', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('move_post', { id: draft.id, post_id: 'p3', position: 1 }))).toBe(3)
  })

  it('MCP remove_post without an image: 3', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('remove_post', { id: draft.id, post_id: 'p3' }))).toBe(3)
  })

  it('MCP remove_post of the post with an image: 4 (P8: one SQL check instead of two draft lists)', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('remove_post', { id: draft.id, post_id: 'p2' }))).toBe(4)
  })

  it('MCP remove_post of the post with an image: no statement returns more than one draft\'s posts (P8)', async () => {
    const spy = spyPerf()
    const seen = []
    useDbQueries(seen)
    try {
      expect(await roundTrips(spy, toolCall('remove_post', { id: draft.id, post_id: 'p2' }))).toBe(4)
    } finally {
      useDbQueries()
    }
    expect(seen.length).toBeGreaterThan(0)
    for (const rows of seen) expect(rows.filter((row) => 'posts' in row).length).toBeLessThanOrEqual(1)
  })

  it('REST GET /api/drafts with an xt_ token: 2 (P5: token lookup and last_used_at in one statement)', async () => {
    const spy = spyPerf()
    const q = await roundTrips(spy, apiRequest('/api/drafts?published=false', { headers: { authorization: `Bearer ${apiToken}` } }))
    expect(q).toBe(2)
  })

  it('REST GET /api/drafts/:id/revisions with the session cookie: 2 (the session check and one statement) (#378)', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}/revisions`, { cookie }))).toBe(2)
  })

  it('REST GET and DELETE /api/drafts/:id/share-views with the session cookie: 2 each (the session check and one statement) (#672)', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}/share-views`, { cookie }))).toBe(2)
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}/share-views`, { method: 'DELETE', cookie }))).toBe(2)
  })

  it('REST GET /api/drafts/:id/revisions/:seq with against=current: 2 (#378)', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}/revisions/1?against=current`, { cookie }))).toBe(2)
  })

  it('REST GET /api/drafts/:id/marks and POST /api/drafts/:id/marks/resolve: 2 each, the session check and one statement (docs/plans/draft-marks.md Task 2)', async () => {
    await db.pg.query("insert into feature_flags (name, audience, value) values ('marks', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
    await db.pg.query("insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, 'p1', 'hebrew', 0, 4, 'Post')", [draft.id, alice.id])
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}/marks`, { cookie }))).toBe(2)
    const { id } = (await db.pg.query('select id from draft_marks where draft_id = $1', [draft.id])).rows[0]
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}/marks/resolve`, { method: 'POST', cookie, body: { ids: [id] } }))).toBe(2)
  })

  it('REST GET /api/drafts with the session cookie: 2', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest('/api/drafts?published=false', { cookie }))).toBe(2)
  })

  // docs/plans/draft-marks.md Task 8: the mark counts of the list are one more column of the same statement, so the numbers do not move.
  it('REST GET /api/drafts and MCP list_drafts with the marks flag on and marked drafts: 2 each, as without marks', async () => {
    await db.pg.query("insert into feature_flags (name, audience, value) values ('marks', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
    const other = await db.insertDraft(alice.id, { title: 'Second', posts: [{ id: 'q1', text: 'Post one', images: [], embeddedTweet: null }] })
    await db.pg.query("insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, 'p1', 'hebrew', 0, 4, 'Post'), ($1, $2, 'p2', 'hebrew', 0, 4, 'Post'), ($3, $2, 'q1', 'shorter', 0, 4, 'Post')", [draft.id, alice.id, other.id])
    const seen = []
    useDbQueries(seen)
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest('/api/drafts?published=false', { cookie }))).toBe(2)
    expect(seen.at(-1).map((row) => row.mark_count).sort()).toEqual([1, 2])
    expect(await roundTrips(spy, apiRequest('/api/drafts?published=false&view=summary', { cookie }))).toBe(2)
    expect(await roundTrips(spy, toolCall('list_drafts', { published: false }))).toBe(2)
    expect(await roundTrips(spy, toolCall('list_drafts', { published: false, detail: 'full' }))).toBe(2)
  })

  // Admin plan A6: suspension is read by the statement each path already runs, so a refused request costs the same.
  it('view as (#289), REST GET /api/drafts with the admin cookie and a claim: 2 (the session check loads the target; normal numbers unchanged)', async () => {
    const admin = await db.insertUser({ github_id: 960015, login: 'shaked' })
    const adminCookie = await db.cookieFor(admin)
    const claim = await sealViewAs({ adminUid: admin.id, adminJti: decodeJwt(adminCookie.split('=')[1]).jti, targetUid: alice.id, targetGh: '1', targetLogin: 'alice', reason: 't', vid: 'v' })
    const spy = spyPerf()
    useDbQueries()
    expect(await roundTrips(spy, apiRequest('/api/drafts?published=false', { cookie: `${adminCookie}; xt_view_as=${claim}` }))).toBe(2)
  })

  it('view as, REST GET /api/drafts with the marks flag on and a marked draft: still 2 (docs/plans/draft-marks.md Task 8)', async () => {
    await db.pg.query("insert into feature_flags (name, audience, value) values ('marks', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
    await db.pg.query("insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, 'p1', 'hebrew', 0, 4, 'Post')", [draft.id, alice.id])
    const admin = await db.insertUser({ github_id: 960015, login: 'shaked' })
    const adminCookie = await db.cookieFor(admin)
    const claim = await sealViewAs({ adminUid: admin.id, adminJti: decodeJwt(adminCookie.split('=')[1]).jti, targetUid: alice.id, targetGh: '1', targetLogin: 'alice', reason: 't', vid: 'v' })
    const spy = spyPerf()
    useDbQueries()
    expect(await roundTrips(spy, apiRequest('/api/drafts?published=false', { cookie: `${adminCookie}; xt_view_as=${claim}` }))).toBe(2)
  })

  it('suspended user, REST GET /api/drafts with the cookie: 1 (the session check; no draft query)', async () => {
    await db.pg.query('update users set suspended_at = now() where id = $1', [alice.id])
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest('/api/drafts?published=false', { cookie }))).toBe(1)
  })

  it('suspended user, REST GET /api/drafts with an xt_ token: 1', async () => {
    await db.pg.query('update users set suspended_at = now() where id = $1', [alice.id])
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest('/api/drafts?published=false', { headers: { authorization: `Bearer ${apiToken}` } }))).toBe(1)
  })

  it('suspended user, MCP list_drafts: 1 (the token check only)', async () => {
    await db.pg.query('update users set suspended_at = now() where id = $1', [alice.id])
    const spy = spyPerf()
    expect(await roundTrips(spy, toolCall('list_drafts', { published: false }))).toBe(1)
  })

  it('REST PATCH /api/drafts/:id with the cookie and a new title: 2', async () => {
    const spy = spyPerf()
    const q = await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}`, { method: 'PATCH', cookie, body: { title: 'Changed' } }))
    expect(q).toBe(2)
  })
})

describe('share link view recording', () => {
  it('GET /share/:token: 2 before the answer, with the owner flag on', async () => {
    await db.setFlagConfig('share_views', 'all', 'on')
    const created = await route(apiRequest(`/api/drafts/${draft.id}/share-tokens`, { method: 'POST', cookie, body: { one_time: false } }))
    const { token: shareToken } = await created.json()
    const spy = spyPerf()
    waited.length = 0
    const q = await roundTrips(spy, apiRequest(`/api/share/${shareToken}.md`, { headers: { 'x-real-ip': '203.0.113.9' } }))
    // The recording write ran (it is awaited here), and it is not one of the request's statements.
    await Promise.all(waited.splice(0))
    expect((await db.pg.query('select count(*)::int as n from share_link_views')).rows[0].n).toBe(1)
    const perf = spy.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith('[perf] ') && line.includes('/share/:token'))
    expect(JSON.parse(perf.at(-1).slice('[perf] '.length)).q).toBe(2)
    expect(q).toBe(2)
  })

  it('the recording write is not counted in the request even when it finishes before the answer', async () => {
    spyPerf()
    const handler = measured(async () => {
      recordShareView({ draftId: draft.id, ownerId: alice.id, token: 'a3f5c9d2-1111-4222-8333-444455556666', format: 'md', ip: '203.0.113.9' })
      await Promise.all(waited.splice(0))
      return new Response('ok')
    })
    const res = await handler(new Request(`${APP_URL}/api/x`))
    expect((await db.pg.query('select count(*)::int as n from share_link_views')).rows[0].n).toBe(1)
    expect(res.headers.get('server-timing')).toContain('q;desc="0"')
  })

  it('the retention cleanup is not counted in the request even when it finishes before the answer', async () => {
    spyPerf()
    resetShareViewCleanupClock()
    const handler = measured(async () => {
      await scheduleShareViewCleanup()
      return new Response('ok')
    })
    const res = await handler(new Request(`${APP_URL}/api/x`))
    expect(res.headers.get('server-timing')).toContain('q;desc="0"')
  })
})

describe('[perf] log safety (plan P1, step 6)', () => {
  it('logs route templates only: no token, draft id, Bearer, xt_, xta_ or cookie', async () => {
    const spy = spyPerf()
    const created = await route(apiRequest(`/api/drafts/${draft.id}/share-tokens`, { method: 'POST', cookie, body: { one_time: false } }))
    const { token: shareToken } = await created.json()
    await route(apiRequest(`/api/share/${shareToken}.md`))
    await route(apiRequest(`/api/drafts/${draft.id}`, { cookie }))
    await route(apiRequest(`/api/drafts/${draft.id}/share-tokens`, { method: 'POST', cookie, body: { one_time: false } }))
    await route(apiRequest(`/api/nothing-here/${draft.id}`, { cookie }))

    const lines = spy.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith('[perf] '))
    expect(lines).toHaveLength(5)
    const text = lines.join('\n')
    for (const secret of [shareToken, draft.id, 'Bearer', 'xt_', 'xta_', 'cookie']) {
      expect(text).not.toContain(secret)
    }
    expect(lines.map((line) => JSON.parse(line.slice('[perf] '.length)).p)).toEqual([
      '/drafts/:id/share-tokens',
      '/share/:token',
      '/drafts/:id',
      '/drafts/:id/share-tokens',
      'unmatched'
    ])
  })
})

describe('connection time (plan P1, step 4)', () => {
  it('a transaction that opens a new connection reports conn 1 and no statement (q 0)', async () => {
    // Real pool code path: no PGlite, a closed port, so connect() fails at once. The connect time
    // is still counted in db and conn, never in q.
    const spy = spyPerf()
    const saved = process.env.DATABASE_URL
    process.env.DATABASE_URL = 'postgres://xt:xt@127.0.0.1:1/xt'
    setQueryImpl(null)
    try {
      const handler = measured(async () => {
        await transaction(async (q) => q('select 1')).catch(() => {})
        return new Response('ok')
      })
      const res = await handler(new Request(`${APP_URL}/api/x`))
      const header = res.headers.get('server-timing') ?? ''
      expect(header).toContain('q;desc="0"')
      expect(header).toContain('conn;desc="1"')
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      if (saved === undefined) delete process.env.DATABASE_URL
      else process.env.DATABASE_URL = saved
      useDbQueries()
    }
    // 15 s: if a sandbox drops packets instead of refusing, the 8 s connect timeout still fits.
  }, 15000)
})

describe('admin read tools (plan A7): 3 statements each (token and count, the query)', () => {
  /** An elevated admin grant (the owner's id) and a tools/call with its token. Test data only. */
  async function adminCall(name, args = {}) {
    const admin = await db.insertUser({ github_id: 960015, login: 'shaked' })
    const { rows } = await db.pg.query(
      "insert into oauth_grants (user_id, client_id, scope, resource, admin_until) values ($1, 'xtc_mcp_test', 'drafts', $2, now() + interval '1 day') returning id",
      [admin.id, MCP]
    )
    const token = (await issuePair(rows[0].id)).access_token
    return new Request(MCP, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        'mcp-protocol-version': MODERN,
        'mcp-method': 'tools/call',
        'mcp-name': name
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } } })
    })
  }

  it('MCP admin_list_users: 3', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, await adminCall('admin_list_users', { limit: 2 }))).toBe(3)
  })

  it('MCP admin_stats: 3', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, await adminCall('admin_stats'))).toBe(3)
  })
})

// H13b (#389): with a master set and sealing on, no number rises. The gate is worked out once per function instance (warmed
// here, as the first request of an instance does) and the user key is seeded by one sealed write first.
describe('query budget with server-key sealing on (H13b)', () => {
  beforeEach(async () => {
    process.env.DRAFT_MASTER_KEY_1 = Buffer.alloc(32, 9).toString('base64') // fake, constant
    resetSealingGate()
    await db.pg.query('delete from data_key_masters')
    await sealingGate()
  })

  afterEach(() => {
    delete process.env.DRAFT_MASTER_KEY_1
    resetSealingGate()
  })

  const seedKey = async () => {
    const res = await route(apiRequest(`/api/drafts/${draft.id}`, { method: 'PATCH', cookie, body: { title: 'Seeded' } }))
    expect(res.status).toBe(200)
    expect((await db.pg.query('select count(*)::int as n from user_data_keys')).rows[0].n).toBe(1)
  }

  it('the first sealed write of a user costs one statement once: REST PATCH /api/drafts/:id with a new title 3, then 2', async () => {
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}`, { method: 'PATCH', cookie, body: { title: 'First' } }))).toBe(3)
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}`, { method: 'PATCH', cookie, body: { title: 'Second' } }))).toBe(2)
  })

  it('REST PATCH /api/drafts/:id 2, MCP update_post 2, add_post 3, get_draft 2, list_drafts 2', async () => {
    await seedKey()
    const spy = spyPerf()
    expect(await roundTrips(spy, apiRequest(`/api/drafts/${draft.id}`, { method: 'PATCH', cookie, body: { title: 'Changed' } }))).toBe(2)
    expect(await roundTrips(spy, toolCall('update_post', { id: draft.id, post_id: 'p3', text: 'Edited' }))).toBe(2)
    expect(await roundTrips(spy, toolCall('add_post', { id: draft.id, text: 'A new post' }))).toBe(3)
    expect(await roundTrips(spy, toolCall('get_draft', { id: draft.id }))).toBe(2)
    expect(await roundTrips(spy, toolCall('list_drafts'))).toBe(2)
    const stored = (await db.pg.query('select title, posts from drafts where id = $1', [draft.id])).rows[0]
    expect(stored.title.startsWith('xenc1:')).toBe(true)
    expect(stored.posts.find((post) => post.id === 'p3').text.startsWith('xenc1:')).toBe(true)
  })
})
