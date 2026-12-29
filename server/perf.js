// Request timing and query counts (plan P1, docs/plans/performance.md). One `[perf]` log line per
// request and a `server-timing` header. The log holds the route TEMPLATE only (`/share/:token`),
// never a real path, id, token, header, body or query string.
import { operationOf } from './metrics/operations.js'
import { AsyncLocalStorage } from 'node:async_hooks'

const als = new AsyncLocalStorage()
// Only these MCP methods reach the log; anything else a client sends is logged as 'other'.
const RPC_METHODS = new Set([
  'server/discover',
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'tools/call',
  'prompts/list',
  'prompts/get',
  'resources/list',
  'resources/read',
  'resources/templates/list'
])
let cold = true

const round = (n) => Math.round(n * 10) / 10
const current = () => als.getStore() ?? null

/**
 * Wraps a route handler. A nested in-process call (an MCP tool) joins the outer request's store.
 * `done(store, status, ms)`, when given, runs after the answer is built; it never changes the answer.
 */
export function measured(fn, done = null) {
  return async (request) => {
    if (current()) return fn(request)
    const wasCold = cold
    cold = false
    const store = {
      method: request.method,
      route: 'unmatched',
      q: 0,
      dbMs: 0,
      conn: 0,
      rpc: null,
      tool: null,
      caller: 'anon',
      cold: wasCold,
      rateLimited: false,
      rpcError: false,
      toolError: false,
      tokens: null,
      errorClass: null,
      errorCode: null
    }
    const start = performance.now()
    const response = await als.run(store, () => fn(request))
    const total = performance.now() - start
    store.operation = operationOf(store, response.status)
    try {
      response.headers.set(
        'server-timing',
        `total;dur=${round(total)}, db;dur=${round(store.dbMs)}, q;desc="${store.q}", ` +
          `conn;desc="${store.conn}", cold;desc="${wasCold ? 1 : 0}"`
      )
    } catch {
      // Some Response objects have immutable headers: such an answer has no timing header.
    }
    // The one informational log on the server: the no-console rule allows only error and warn.
    // eslint-disable-next-line no-console
    console.log(
      '[perf] ' +
        JSON.stringify({
          m: request.method,
          p: store.route,
          s: response.status,
          ms: round(total),
          q: store.q,
          db: round(store.dbMs),
          conn: store.conn,
          cold: wasCold ? 1 : 0,
          region: process.env.VERCEL_REGION ?? null,
          rpc: store.rpc,
          tool: store.tool,
          ...(store.operation && { operation: store.operation })
        })
    )
    if (done) {
      try {
        done(store, response.status, total)
      } catch {
        // Recording must never change the answer.
      }
    }
    return response
  }
}

/**
 * Runs `fn` outside this request's store, so its statements are not counted in the request's q. For work that
 * starts before the answer but is not part of it (a best-effort write kept alive by waitUntil).
 */
export function outsideRequest(fn) {
  return als.exit(fn)
}

/** The matched route template, e.g. `/drafts/:id`. The first one set in a request wins (the outer one). */
export function setRoute(template) {
  const store = current()
  if (store && store.route === 'unmatched') store.route = template
}

/** One SQL statement: counts a round trip. `fresh` means a new connection was opened for it. */
export function noteQuery(ms, fresh) {
  const store = current()
  if (!store) return
  store.q += 1
  store.dbMs += ms
  if (fresh) store.conn += 1
}

/** Time spent opening a connection. It is not a statement, so it does not count in `q`. */
export function noteConnect(ms, fresh) {
  const store = current()
  if (!store) return
  store.dbMs += ms
  if (fresh) store.conn += 1
}

/** The JSON-RPC method and, for tools/call, the tool name (the caller passes null for an unknown name). */
export function noteRpc(method, tool) {
  const store = current()
  if (!store) return
  store.rpc = RPC_METHODS.has(method) ? method : 'other'
  store.tool = tool ?? null
}

/** Who is calling: web, token, mcp, ci or anon (the default). Set by the path that resolves the caller. */
export function noteCaller(kind) {
  const store = current()
  if (store) store.caller = kind
}

/** An outcome the status code cannot show: rateLimited, rpcError or toolError (plan O2). */
export function noteOutcome(flag) {
  const store = current()
  if (store) store[flag] = true
}

/** The estimated size of an MCP call: { in, out } in tokens, or null when it is not measured (#1045). */
export function noteTokens(tokens) {
  const store = current()
  if (store) store.tokens = tokens
}

export function noteGo(code, http) {
  const store = current()
  if (!store) return
  store.goCode = code
  store.webhookStatus = Number.isInteger(http) && http >= 100 && http <= 599 ? http : null
}

const ERROR_CLASS = /^[A-Za-z][A-Za-z0-9]{0,39}$/
const ERROR_CODE = /^(?:[A-Z][A-Z0-9_]{0,29}|\d{5})$/

/**
 * The class name and code of the error behind a 5xx answer (plan M4, #450). Both are kept only when
 * they have the shape of a class name or a code; anything else is dropped (class 'Error', code null).
 */
export function noteError(err) {
  const store = current()
  if (!store) return
  let name = null
  let code = null
  try {
    name = typeof err?.name === 'string' ? err.name : null
    code = typeof err?.code === 'string' ? err.code : null
  } catch {
    // A getter that throws tells nothing: the class stays the default.
  }
  store.errorClass = name && ERROR_CLASS.test(name) ? name : 'Error'
  store.errorCode = code && ERROR_CODE.test(code) ? code : null
}
