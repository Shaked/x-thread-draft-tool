// Observability plan O2 (#333): each request adds one row to the hourly rollup (metrics_hourly).
// A request that used no SQL (q = 0) is held in memory and written with the next request on this
// instance that does use the database, so a health check does not wake Neon. Best effort: pending
// rows are lost when the instance stops. Nothing here changes the answer of a request.
// The write of a request that used the database starts one event-loop turn after the answer (#893): the rows of every
// request that ends in that turn go in the same statement, with the same sums, instead of one insert per request.
import { randomUUID } from 'node:crypto'
import { waitUntil } from '@vercel/functions'
import { query } from '../db.js'
import { SOURCES } from '../ops/sources.js'
import { normalizeEvent } from '../ops/events.js'
import { merge, oneHot } from './histogram.js'
import { MCP_FAMILIES } from './client-family.js'
import { reportToolCall } from './posthog.js'

const CALLERS = new Set(['web', 'token', 'ci', 'anon', ...MCP_FAMILIES])
const COLUMNS = [
  'hour', 'route', 'op', 'caller', 'n', 'n_3xx', 'n_4xx', 'n_429', 'n_5xx', 'n_tool_error',
  'sum_ms', 'max_ms', 'sum_db_ms', 'sum_q', 'sum_conn', 'cold', 'n_sized', 'sum_in_tokens', 'sum_out_tokens', 'buckets'
]
const SUMMED = ['n', 'n_3xx', 'n_4xx', 'n_429', 'n_5xx', 'n_tool_error', 'sum_ms', 'sum_db_ms', 'sum_q', 'sum_conn', 'cold', 'n_sized', 'sum_in_tokens', 'sum_out_tokens']

const pending = new Map()
const inflight = new Set()
// Rows waiting for the next write, and that write (null when none is scheduled).
let queued = new Map()
let queuedPromise = null

/** The write that carries the rows queued now. It starts on the next turn of the event loop; it never rejects. */
function queuedWrite() {
  if (queuedPromise) return queuedPromise
  queuedPromise = new Promise((resolve) => setImmediate(resolve)).then(() => {
    const rows = [...queued.values()]
    queued = new Map()
    queuedPromise = null
    return writeRows(rows).catch(() => {
      // Logged without the error: a message could hold request data. The answer is already sent.
      console.warn('[metrics] write failed')
    })
  })
  return queuedPromise
}

// Central metrics plan M4 (#450): one prod/error event per 5xx answer, with the detail of that error only.
// Every 5xx count is metrics_hourly.n_5xx (decision D2). Production only, and only with the request's own
// write (q > 0), so a health check never adds an event. Caps: 20 per instance per hour, 200 per UTC day.
const EVENTS_PER_KIND_PER_HOUR = 20
const EVENTS_PER_KIND_PER_DAY = 200
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,60}$/
function eventBudget() {
  let lastHour = null
  let count = 0
  return hour => {
    if (hour !== lastHour) {
      lastHour = hour
      count = 0
    }
    return ++count <= EVENTS_PER_KIND_PER_HOUR
  }
}

let errorBudgetLeft = eventBudget()
let operationBudgetLeft = eventBudget()

/** The one event of a 5xx answer, built by normalizeEvent (M1), or null. Keeps no message, path or id. */
function errorEventOf(store, status, ms, now) {
  if (process.env.VERCEL_ENV !== 'production' || status < 500 || store.q === 0) return null
  if (!errorBudgetLeft(hourStart(now))) return null
  const raw = {
    source: 'prod',
    kind: 'error',
    id: randomUUID(),
    at: new Date(now).toISOString(),
    name: store.route === 'unmatched' ? 'unmatched' : `${store.method} ${store.route}`,
    status: String(status),
    ms: Math.min(Math.round(ms), 2147483647),
    attrs: {
      error: store.errorClass,
      code: store.errorCode,
      region: process.env.VERCEL_REGION ?? null,
      tool: store.tool && TOOL_NAME.test(store.tool) ? store.tool : null
    }
  }
  // The one listed repo: this app. The insert counts today's rows of the kind, so the daily cap holds across instances.
  return normalizeEvent(raw, { repo: SOURCES[0], now }).event ?? null
}

// $10 is the start of the UTC day, $11 the daily cap. The insert is skipped when the cap is reached.
const EVENT_INSERT = `
  insert into ops_events (repo_id, source, kind, id, at, name, status, ms, attrs, link)
  select $1::bigint, $2::text, $3::text, $4::text, $5::timestamptz, $6::text, $7::text, $8::integer, $9::jsonb, null
  where (select count(*) from ops_events where repo_id = $1::bigint and source = $2::text and kind = $3::text and at >= $10::timestamptz) < $11
  on conflict (repo_id, source, kind, id) do nothing`

async function writeEvent(event) {
  const dayStart = `${event.at.slice(0, 10)}T00:00:00.000Z`
  await query(EVENT_INSERT, [
    event.repo_id,
    event.source,
    event.kind,
    event.id,
    event.at,
    event.name,
    event.status,
    event.ms,
    JSON.stringify(event.attrs),
    dayStart,
    EVENTS_PER_KIND_PER_DAY
  ])
}

/** Test helper: the per-instance hourly budget starts again. */
export function resetErrorBudgetForTests() {
  errorBudgetLeft = eventBudget()
  operationBudgetLeft = eventBudget()
}

/** METRICS_DISABLED=1 turns the write off. Read on every request, so a test can change it. */
function metricsEnabled() {
  return process.env.METRICS_DISABLED !== '1'
}

function hourStart(now) {
  const d = new Date(now)
  d.setUTCMinutes(0, 0, 0)
  return d.toISOString()
}

// The op is a fixed name: an MCP method, or tool:<name> for a known tool. Anything else is 'other'.
function opOf(store) {
  if (store.rpc === 'tools/list') return 'tools/list'
  if (store.rpc === 'tools/call' && store.tool && store.tool !== 'list' && store.tool !== 'admin-list') return `tool:${store.tool}`
  if (store.rpc) return store.rpc
  return '-'
}

/** One row for this request, built from its store before any await, so nothing later changes it. */
export function rowOf(store, status, ms, now = Date.now()) {
  const rateLimited = status === 429 || store.rateLimited
  const clientError = (status >= 400 && status < 500 && status !== 429) || store.rpcError
  return {
    hour: hourStart(now),
    // Method and template (GET /drafts/:id), as the plan keys a row. An unmatched path has no method.
    route: store.route === 'unmatched' ? 'unmatched' : `${store.method} ${store.route}`,
    op: opOf(store),
    caller: CALLERS.has(store.caller) ? store.caller : 'anon',
    n: 1,
    n_3xx: status >= 300 && status < 400 ? 1 : 0,
    n_4xx: clientError ? 1 : 0,
    n_429: rateLimited ? 1 : 0,
    n_5xx: status >= 500 ? 1 : 0,
    n_tool_error: store.toolError ? 1 : 0,
    sum_ms: ms,
    max_ms: ms,
    sum_db_ms: store.dbMs,
    sum_q: store.q,
    sum_conn: store.conn,
    cold: store.cold ? 1 : 0,
    n_sized: store.tokens ? 1 : 0,
    sum_in_tokens: store.tokens?.in ?? 0,
    sum_out_tokens: store.tokens?.out ?? 0,
    buckets: oneHot(ms)
  }
}

// Adds a row into a map keyed by its primary key, so one statement never names a key twice.
function addInto(map, row) {
  const key = [row.hour, row.route, row.op, row.caller].join('\u0000')
  const existing = map.get(key)
  if (!existing) {
    map.set(key, { ...row, buckets: [...row.buckets] })
    return
  }
  for (const column of SUMMED) existing[column] += row[column]
  existing.max_ms = Math.max(existing.max_ms, row.max_ms)
  existing.buckets = merge(existing.buckets, row.buckets)
}

function pgArray(values) {
  return `{${values.join(',')}}`
}

// One multi-row insert. Every right-hand side names its table: a bare column name is ambiguous in
// `on conflict do update` (checked in PGlite by the O1 tests).
async function writeRows(rows) {
  const params = []
  const tuples = rows.map((row) => {
    const marks = COLUMNS.map((column) => {
      params.push(column === 'buckets' ? pgArray(row.buckets) : row[column])
      return column === 'buckets' ? `$${params.length}::int[]` : `$${params.length}`
    })
    return `(${marks.join(', ')})`
  })
  const sets = SUMMED.map((c) => `${c} = metrics_hourly.${c} + excluded.${c}`)
  const text = `
    insert into metrics_hourly (${COLUMNS.join(', ')})
    values ${tuples.join(', ')}
    on conflict (hour, route, op, caller) do update set
      ${sets.join(',\n      ')},
      max_ms = greatest(metrics_hourly.max_ms, excluded.max_ms),
      buckets = array(
        select a + b from unnest(metrics_hourly.buckets, excluded.buckets) with ordinality as t(a, b, i) order by i
      )`
  await query(text, params)
}

/**
 * Records one request. A request with no SQL (store.q = 0) only goes to the pending rows. A request
 * that used the database queues its own row with the pending rows; one statement writes every row
 * queued until the next turn of the event loop. Resolves when that write is done; it never rejects.
 */
function recordRequest(store, status, ms, now = Date.now()) {
  if (!metricsEnabled()) return Promise.resolve()
  const row = rowOf(store, status, ms, now)
  if (store.q === 0) {
    addInto(pending, row)
    return Promise.resolve()
  }
  for (const held of pending.values()) addInto(queued, held)
  pending.clear()
  addInto(queued, row)
  const writes = [queuedWrite()]
  const event = errorEventOf(store, status, ms, now)
  if (event) {
    writes.push(writeEvent(event).catch(() => {
      console.warn('[metrics] error event write failed')
    }))
  }
  const op = store.operation
  if (op && process.env.VERCEL_ENV === 'production' && operationBudgetLeft(hourStart(now))) {
    const { name, status: outcome, ...attrs } = op
    writes.push(writeEvent({
      repo_id: SOURCES[0].repository_id, source: 'prod', kind: 'operation', id: randomUUID(),
      at: new Date(now).toISOString(), name, status: outcome, ms: Math.round(ms), attrs
    }).catch(() => console.warn('[metrics] operation write failed')))
  }
  return Promise.all(writes)
}

/** Called after each answer. waitUntil keeps the write and the PostHog report alive after the response on Vercel. */
export function afterRequest(store, status, ms) {
  const write = recordRequest(store, status, ms)
  const report = metricsEnabled() ? reportToolCall(store, status, ms) : null
  const work = Promise.all([write, report])
  inflight.add(work)
  work.then(() => inflight.delete(work))
  try {
    waitUntil(work)
  } catch {
    // Outside Vercel waitUntil is not available. The write still runs; flushMetrics waits for it.
  }
}

/** Resolves when every write and report started so far has finished (tests and shutdown). */
export async function flushMetrics() {
  await Promise.all([...inflight])
}
