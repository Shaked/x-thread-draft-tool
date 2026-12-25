// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupTestDb, apiRequest, APP_URL } from './helpers/db.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { route } from '../../server/router.js'
import { setQueryImpl } from '../../server/db.js'
import { callTokens, estimateTokens } from '../../server/mcp/token-estimate.js'
import { afterRequest, flushMetrics, rowOf } from '../../server/metrics/record.js'
import { reportToolCall, toolEventOf } from '../../server/metrics/posthog.js'

// Observability plan O2 (#333): one row per request in metrics_hourly, written after the answer.
// The API suite turns writes off by default (tests/api/helpers/metrics-off.js); this file turns them on.
let db
let cookie
let mcpToken

// A signed-in list of drafts runs SQL, so it is a request that writes (q > 0).
const listDrafts = () => apiRequest('/api/auth/me', { cookie })

beforeAll(async () => {
  db = await setupTestDb()
  process.env.METRICS_DISABLED = '0'
  const alice = await db.insertUser({ github_id: 77, login: 'metrics-test' })
  cookie = await db.cookieFor(alice)
  await db.pg.query(
    "insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing"
  )
  const { rows: grant } = await db.pg.query(
    "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id",
    [alice.id, `${APP_URL}/api/mcp`]
  )
  mcpToken = (await issuePair(grant[0].id)).access_token
})

// An MCP call from a signed-in client (the MCP endpoint; caller kind is the client's app family, O3).
function mcpCall(name, token = mcpToken, args = '{"published":false}') {
  return new Request(`${APP_URL}/api/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'tools/call',
      'mcp-name': name
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: 'ARGS', _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }
    }).replace('"ARGS"', args)
  })
}

afterAll(() => {
  process.env.METRICS_DISABLED = '1'
})

beforeEach(async () => {
  await flushMetrics()
  await db.pg.exec('delete from metrics_hourly')
})

const rows = async () => (await db.pg.query('select * from metrics_hourly order by route, op, caller')).rows
const count = (r) => Number(r.n)

describe('recording one request', () => {
  it('adds exactly 1 to n, and to no status-class counter for a 200', async () => {
    const res = await route(listDrafts())
    await flushMetrics()
    expect(res.status).toBe(200)
    const [row] = await rows()
    expect(count(row)).toBe(1)
    expect(['n_3xx', 'n_4xx', 'n_429', 'n_5xx'].filter((c) => Number(row[c]) !== 0)).toEqual([])
    expect(row.buckets).toHaveLength(65)
    expect(row.buckets.reduce((a, b) => a + b, 0)).toBe(1)
  })

  it('counts a 4xx answer once in n_4xx', async () => {
    const res = await route(apiRequest('/api/drafts/11111111-1111-4111-8111-111111111111', { cookie }))
    await flushMetrics()
    expect(res.status).toBe(404)
    const [row] = await rows()
    expect([Number(row.n_4xx), Number(row.n_5xx), Number(row.n_3xx)]).toEqual([1, 0, 0])
  })

  it('two requests in the same hour share one row', async () => {
    await route(listDrafts())
    await route(listDrafts())
    await flushMetrics()
    const all = await rows()
    expect(all).toHaveLength(1)
    expect(count(all[0])).toBe(2)
  })

  it('two requests that end in the same turn are written by one insert, with the same sums (#893)', async () => {
    const original = async (text, params = []) => {
      const result = await db.pg.query(text, params)
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    }
    let inserts = 0
    setQueryImpl(async (text, params = []) => {
      if (text.includes('insert into metrics_hourly')) inserts++
      return original(text, params)
    })
    const store = (ms) => ({ method: 'GET', route: '/auth/me', caller: 'web', q: 2, dbMs: ms, conn: 0, cold: false })
    try {
      afterRequest(store(1), 200, 5)
      afterRequest(store(2), 404, 7)
      await flushMetrics()
    } finally {
      setQueryImpl(original)
    }
    const all = await rows()
    expect(all).toHaveLength(1)
    expect([count(all[0]), Number(all[0].n_4xx), Number(all[0].sum_ms), Number(all[0].max_ms), Number(all[0].sum_db_ms), Number(all[0].sum_q)]).toEqual([2, 1, 12, 7, 3, 4])
    expect(all[0].buckets.reduce((a, b) => a + b, 0)).toBe(2)
    expect(inserts).toBe(1)
  })

  it('stores the route template and never an id or xt_ value', async () => {
    const id = '22222222-2222-4222-8222-222222222222'
    await route(apiRequest(`/api/drafts/${id}`, { cookie }))
    await flushMetrics()
    const text = JSON.stringify(await rows())
    expect(text).toContain('GET /drafts/:id')
    expect(text).not.toContain(id)
    expect(text).not.toContain('xt_')
  })
})

describe('MCP calls', () => {
  it('an unknown tool is a JSON-RPC error: one row, caller mcp:other, op tools/call, counted once in n_4xx', async () => {
    await route(mcpCall('no_such_tool'))
    await flushMetrics()
    const [row] = await rows()
    expect(row.route).toBe('POST /mcp')
    expect(row.caller).toBe('mcp:other')
    expect(row.op).toBe('tools/call')
    expect([Number(row.n_4xx), Number(row.n_429), Number(row.n_tool_error)]).toEqual([1, 0, 0])
  })

  it('a call through a grant of the Claude web client is stored with caller mcp:claude, never the client_id', async () => {
    const alice = await db.pg.query("select id from users where login = 'metrics-test'")
    await db.pg.query(
      `insert into oauth_clients (client_id, kind, client_name, redirect_uris)
       values ('xtc_mcp_claude_web', 'registered', 'Claude', '{https://claude.ai/api/mcp/auth_callback}') on conflict do nothing`
    )
    const { rows: grant } = await db.pg.query(
      "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_claude_web', 'drafts', $2) returning id",
      [alice.rows[0].id, `${APP_URL}/api/mcp`]
    )
    const token = (await issuePair(grant[0].id)).access_token
    await route(mcpCall('no_such_tool', token))
    await flushMetrics()
    const [row] = await rows()
    expect(row.caller).toBe('mcp:claude')
    expect(JSON.stringify(row)).not.toContain('xtc_mcp_claude_web')
  })

  it('stores the estimated tokens of a tool call; a protocol error is not measured (#1045)', async () => {
    await route(mcpCall('list_drafts'))
    await route(mcpCall('list_drafts'))
    await route(mcpCall('no_such_tool'))
    await flushMetrics()
    const all = await rows()
    const listed = all.find((r) => r.op === 'tool:list_drafts')
    // {"published":false} is 6 estimated tokens.
    expect([Number(listed.n_sized), Number(listed.sum_in_tokens)]).toEqual([2, 12])
    expect(Number(listed.sum_out_tokens)).toBeGreaterThan(12)
    expect(Number(all.find((r) => r.op === 'tools/call').n_sized)).toBe(0)
  })
})

describe('a call that cannot be measured', () => {
  it('still gets its normal answer, and is counted without a size', async () => {
    // Parsed without a problem, too deep for JSON.stringify.
    const deep = `{"published":false,"extra":${'['.repeat(100000)}${']'.repeat(100000)}}`
    const response = await route(mcpCall('list_drafts', mcpToken, deep))
    expect(response.status).toBe(200)
    expect((await response.json()).result.content[0].type).toBe('text')
    await flushMetrics()
    const [row] = await rows()
    expect([row.op, count(row), Number(row.n_5xx), Number(row.n_sized)]).toEqual(['tool:list_drafts', 1, 0, 0])
  })
})

describe('rate limit', () => {
  it('the 121st tools/call in a minute is a rate-limited answer and counts once in n_429 for its tool', async () => {
    // The limit counts per calendar minute (date_trunc in server/mcp/rate.js). Freeze the clock at the last
    // second of a minute so the 121 calls can never cross the boundary, whatever the wall clock says.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-26T10:43:59.900Z') })
    try {
      for (let i = 0; i < 121; i += 1) await route(mcpCall('list_drafts'))
    } finally {
      vi.useRealTimers()
    }
    await flushMetrics()
    const [row] = (await rows()).filter((r) => r.op === 'tool:list_drafts')
    expect(count(row)).toBe(121)
    expect([Number(row.n_429), Number(row.n_4xx)]).toEqual([1, 0])
  }, 60000)
})

describe('requests that use no SQL', () => {
  it('a signed-in cookie request through authenticate() is caller web, not anon', async () => {
    await route(listDrafts())
    await flushMetrics()
    expect((await rows()).map((r) => r.caller)).toEqual(['web'])
  })

  it('sign-out (readSession only, no authenticate) is caller web and one row', async () => {
    const bob = await db.insertUser({ github_id: 78, login: 'metrics-logout' })
    const bobCookie = await db.cookieFor(bob)
    const res = await route(apiRequest('/api/auth/logout', { method: 'POST', cookie: bobCookie }))
    await flushMetrics()
    expect(res.status).toBeLessThan(500)
    const logout = (await rows()).filter((r) => r.route === 'POST /auth/logout')
    expect(logout).toHaveLength(1)
    expect(logout[0].caller).toBe('web')
  })

  it('a health check runs no SQL, and its count is written with the next request that does', async () => {
    const health = await route(apiRequest('/api/health'))
    expect(health.headers.get('server-timing')).toContain('q;desc="0"')
    await flushMetrics()
    expect((await rows()).some((r) => r.route === 'GET /health')).toBe(false)

    await route(listDrafts())
    await flushMetrics()
    const healthRow = (await rows()).find((r) => r.route === 'GET /health')
    expect(healthRow).toBeDefined()
    expect(count(healthRow)).toBe(1)
  })
})

describe('failure and switch', () => {
  it('a write that fails still returns the normal answer and logs no error details', async () => {
    const original = async (text, params = []) => {
      const result = await db.pg.query(text, params)
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    }
    setQueryImpl(async (text, params = []) => {
      if (text.includes('metrics_hourly')) throw new Error('injected failure with secret-text')
      return original(text, params)
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const res = await route(listDrafts())
      expect(res.status).toBe(200)
      await flushMetrics()
      expect(warn).toHaveBeenCalledWith('[metrics] write failed')
      expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-text')
    } finally {
      warn.mockRestore()
      setQueryImpl(original)
    }
  })

  it('METRICS_DISABLED=1 writes nothing', async () => {
    process.env.METRICS_DISABLED = '1'
    try {
      await route(listDrafts())
      await flushMetrics()
      expect(await rows()).toEqual([])
    } finally {
      process.env.METRICS_DISABLED = '0'
    }
  })
})

describe('rowOf (pure mapping)', () => {
  const base = {
    method: 'GET', route: '/drafts/:id', rpc: null, tool: null, caller: 'web', q: 1, dbMs: 2, conn: 0,
    cold: false, rateLimited: false, rpcError: false, toolError: false
  }
  const at = Date.parse('2026-11-25T10:42:17Z')

  it('keys a row by method and template, and an unmatched path by unmatched alone', () => {
    expect(rowOf(base, 200, 5, at).route).toBe('GET /drafts/:id')
    expect(rowOf({ ...base, route: 'unmatched' }, 404, 5, at).route).toBe('unmatched')
  })

  it('uses the UTC hour start', () => {
    expect(rowOf(base, 200, 5, at).hour).toBe('2026-11-25T10:00:00.000Z')
  })

  it('counts a 429 HTTP status in n_429, not n_4xx', () => {
    const r = rowOf(base, 429, 5, at)
    expect([r.n_429, r.n_4xx]).toEqual([1, 0])
  })

  it('counts a rate-limited MCP call (HTTP 200) in n_429', () => {
    const r = rowOf({ ...base, rateLimited: true }, 200, 5, at)
    expect([r.n_429, r.n_4xx]).toEqual([1, 0])
  })

  it('counts a JSON-RPC error (HTTP 200) in n_4xx and a tool error in n_tool_error', () => {
    const r = rowOf({ ...base, rpcError: true, toolError: true }, 200, 5, at)
    expect([r.n_4xx, r.n_tool_error]).toEqual([1, 1])
  })

  it('keeps the estimated tokens of a measured call, and 0 for a request that is not measured', () => {
    const sizes = (r) => [r.n_sized, r.sum_in_tokens, r.sum_out_tokens]
    expect(sizes(rowOf({ ...base, tokens: { in: 12, out: 340 } }, 200, 5, at))).toEqual([1, 12, 340])
    expect(sizes(rowOf(base, 200, 5, at))).toEqual([0, 0, 0])
  })

  it('names a known tool as tool:<name>, and a tools/list as its method', () => {
    expect(rowOf({ ...base, rpc: 'tools/call', tool: 'get_draft' }, 200, 5, at).op).toBe('tool:get_draft')
    expect(rowOf({ ...base, rpc: 'tools/list', tool: 'list' }, 200, 5, at).op).toBe('tools/list')
    expect(rowOf({ ...base, rpc: 'tools/call', tool: null }, 200, 5, at).op).toBe('tools/call')
  })

  it('stores any caller outside the fixed list as anon', () => {
    expect(rowOf({ ...base, caller: 'someone-else' }, 200, 5, at).caller).toBe('anon')
  })
})

// The _TOKENS numbers were counted once with the o200k_base tokenizer (#1045); it is not a dependency of the app.
const EN = 'Most teams treat their backlog as a promise. It is not one. It is a list of guesses made on days when you knew less than you know today, and the older a guess is the less it deserves your attention.'
const EN_TOKENS = 45
const HE = 'רוב הצוותים מתייחסים לרשימת המשימות שלהם כאל הבטחה. היא לא הבטחה. היא רשימה של ניחושים מהימים שבהם ידעתם פחות ממה שאתם יודעים היום.'
const HE_TOKENS = 47
const JSON_TEXT = '{"draft":{"id":"8f14e45f-ceea-467f-a0e6-1b2c3d4e5f60","title":"Backlog","version":3,"posts":[{"id":"c9f0f895-fb98-4b91-99c4-0a1b2c3d4e5f","position":1,"text":"Most teams treat their backlog as a promise.","weighted_length":44}],"updated_at":"2026-12-23T08:11:00.000Z"}}'
const JSON_TOKENS = 118

describe('estimateTokens', () => {
  it.each([
    ['English prose', EN, EN_TOKENS],
    ['Hebrew prose', HE, HE_TOKENS],
    ['JSON with ids', JSON_TEXT, JSON_TOKENS]
  ])('is within 15% of a real tokenizer: %s', (_, text, tokens) => {
    expect(Math.abs(estimateTokens(text) / tokens - 1)).toBeLessThan(0.15)
  })

  it('is 0 for no text', () => {
    expect(estimateTokens('')).toBe(0)
  })
})

describe('callTokens', () => {
  const result = { content: [{ type: 'text', text: 'one two' }, { type: 'text', text: 'three' }], structuredContent: { big: 'x '.repeat(500) }, _meta: { view: 'y '.repeat(500) } }

  it('counts the text parts of a tool answer, not the view data', () => {
    expect(callTokens('tools/call', { name: 'get_draft', arguments: {} }, result)).toEqual({ in: 0, out: 3 })
  })

  it('counts the arguments without image bytes, and takes missing or null arguments', () => {
    const small = callTokens('tools/call', { arguments: { id: 'abc' } }, result).in
    expect(small).toBeGreaterThan(0)
    expect(callTokens('tools/call', { arguments: { id: 'abc', data: 'A'.repeat(100000) } }, result).in).toBe(small)
    expect(callTokens('tools/call', { arguments: null }, result).in).toBe(0)
    expect(callTokens('tools/call', {}, result).in).toBe(0)
  })

  it('counts the tool list as a model gets it, and the instructions', () => {
    const tool = { name: 'a', description: 'b', inputSchema: { type: 'object' } }
    const listed = callTokens('tools/list', {}, { tools: [tool] })
    expect(callTokens('tools/list', {}, { tools: [{ ...tool, _meta: { icon: 'z '.repeat(500) } }] })).toEqual(listed)
    expect(callTokens('initialize', {}, { instructions: 'one two three' })).toEqual({ in: 0, out: 3 })
  })

  it('does not measure what no model reads', () => {
    expect(callTokens('resources/read', {}, { contents: [{ text: '<html>' }] })).toBeNull()
    expect(callTokens('ping', {}, {})).toBeNull()
  })
})

describe('PostHog report of a tool call', () => {
  const call = {
    caller: 'mcp:claude', rpc: 'tools/call', tool: 'get_draft', tokens: { in: 12, out: 340 }, rateLimited: false, rpcError: false,
    toolError: false, route: '/mcp', errorClass: 'SecretError', errorCode: 'E_SECRET', args: 'draft text'
  }
  const props = (store, status = 200) => toolEventOf({ ...call, ...store }, status, 41.6).properties
  const load = async () => ({ host: 'https://posthog.test', key: 'public-key' })

  // The privacy page and Shaked's yes name these fields. A new one needs both.
  it('has only the allowed fields', () => {
    const event = toolEventOf(call, 200, 41.6, Date.parse('2026-12-25T10:00:00.042Z'))
    const { $session_id: session, ...rest } = event.properties
    expect(rest).toEqual({
      $geoip_disable: true, $mcp_source: 'posthog_mcp_analytics', $mcp_server_name: 'x-thread-draft-tool', $mcp_client_name: 'claude',
      $mcp_tool_name: 'get_draft', $mcp_duration_ms: 42, $mcp_is_error: false, estimated_input_tokens: 12, estimated_output_tokens: 340
    })
    expect(Object.keys(event).sort()).toEqual(['distinct_id', 'event', 'options', 'properties', 'timestamp', 'uuid'])
    expect([event.event, event.distinct_id, event.options]).toEqual(['$mcp_tool_call', session, { process_person_profile: false }])
    expect(toolEventOf(call, 200, 41.6).distinct_id).not.toBe(session)
  })

  it('names the kind of failure, never the error', () => {
    const kind = (store, status) => props(store, status).$mcp_error_type
    expect([kind({ toolError: true }), kind({ rateLimited: true }), kind({ rpcError: true }), kind({}, 500)]).toEqual(['Error', 'rate_limited', 'validation', 'internal'])
    expect(JSON.stringify(props({}, 500))).not.toContain('SECRET')
  })

  it('reports a tool list without a tool, and leaves out an unknown tool, other methods and people', () => {
    const list = toolEventOf({ ...call, rpc: 'tools/list', tool: 'admin-list' }, 200, 5)
    expect([list.event, '$mcp_tool_name' in list.properties]).toEqual(['$mcp_tools_list', false])
    for (const store of [{ tool: null }, { rpc: 'ping', tool: null }, { caller: 'web' }, { caller: 'ci' }]) {
      expect(toolEventOf({ ...call, ...store }, 200, 5)).toBeNull()
    }
    expect(toolEventOf(call, 202, 5)).toBeNull() // no id: nothing ran
  })

  it('sends one report for a real call through the server, and none with METRICS_DISABLED=1', async () => {
    const send = vi.fn(async () => new Response('{}'))
    vi.doMock('../../server/generated/posthog.js', () => ({ default: { host: 'https://posthog.test', key: 'public-key' } }))
    vi.stubGlobal('fetch', send)
    vi.stubEnv('VERCEL_ENV', 'production')
    try {
      await route(mcpCall('list_drafts'))
      await flushMetrics()
      expect(send).toHaveBeenCalledTimes(1)
      const [event] = JSON.parse(send.mock.calls[0][1].body).batch
      expect([event.properties.$mcp_tool_name, event.properties.$mcp_client_name, event.properties.estimated_input_tokens]).toEqual(['list_drafts', 'other', 6])

      vi.stubEnv('METRICS_DISABLED', '1')
      await route(mcpCall('list_drafts'))
      await flushMetrics()
      expect(send).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
      vi.doUnmock('../../server/generated/posthog.js')
    }
  })

  it('sends in production only, and a failed send never rejects', async () => {
    const send = vi.fn(async () => new Response('{}'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      vi.stubEnv('VERCEL_ENV', 'preview')
      await reportToolCall(call, 200, 5, { load, send })
      expect(send).not.toHaveBeenCalled()

      vi.stubEnv('VERCEL_ENV', 'production')
      await reportToolCall(call, 200, 5, { load, send })
      const [url, init] = send.mock.calls[0]
      expect([url, init.headers.authorization]).toEqual(['https://posthog.test/i/v1/analytics/events', 'Bearer public-key'])
      expect(JSON.parse(init.body).batch).toHaveLength(1)

      await reportToolCall(call, 200, 5, { load: async () => null, send })
      expect(send).toHaveBeenCalledTimes(1)
      expect(warn).not.toHaveBeenCalled()

      await reportToolCall(call, 200, 5, { load, send: async () => { throw new Error('secret-text') } })
      await reportToolCall(call, 200, 5, { load, send: async () => new Response('', { status: 503 }) })
      expect(warn.mock.calls).toEqual([['[posthog] tool call not sent'], ['[posthog] tool call not sent: 503']])
    } finally {
      vi.unstubAllEnvs()
      warn.mockRestore()
    }
  })
})
