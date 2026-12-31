import pg from 'pg'
import { attachDatabasePool } from '@vercel/functions'
import { noteConnect, noteQuery } from './perf.js'

let pool = null
let impl = null
// Tests (PGlite) have one connection, so their transactions are serialised here.
let implTail = Promise.resolve()

/**
 * Options of the pg pool. One connection per instance, kept open for 60 s when idle (pg's default is 10 s) so the next request
 * reuses it. Timeouts make a stalled connection fail in seconds. `verify-full` is what pg 8 does for these modes; pg 9 checks less.
 */
export function poolOptions() {
  return {
    connectionString: process.env.DATABASE_URL?.replace(/^(?!.*uselibpqcompat)(.*[?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/, '$1verify-full'),
    max: 1,
    idleTimeoutMillis: 60000,
    connectionTimeoutMillis: 8000,
    query_timeout: 15000
  }
}

function getPool() {
  if (!pool) {
    pool = new pg.Pool(poolOptions())
    // Lets Vercel wait for the idle connection before the instance suspends (Fluid compute).
    attachDatabasePool(pool)
  }
  return pool
}

/** Times one step on the database for the [perf] line (perf.js). `fresh` means it opened a connection. */
async function timed(note, fresh, run) {
  const start = performance.now()
  try {
    return await run()
  } finally {
    note(performance.now() - start, fresh)
  }
}
const counted = (run) => timed(noteQuery, false, run)
// What pg and pg-pool say when no connection opened in time. Then nothing was sent, so a second try runs nothing twice.
const NOT_CONNECTED = /^(Connection terminated due to connection timeout|timeout exceeded when trying to connect|timeout expired)$/

/** Times `run(pool)`, and runs it once more when no connection opened in time: Neon can take seconds to wake up. */
function connecting(note, run) {
  // Read before getPool(), which creates the pool: a pool with no client opens a new connection (the cold path).
  const fresh = pool === null || pool.totalCount === 0
  return timed(note, fresh, () => run(getPool()).catch((err) => (NOT_CONNECTED.test(err.message) ? run(getPool()) : Promise.reject(err))))
}

/**
 * Runs one parameterised statement and resolves to `{ rows }`.
 * Uses a lazily created pool with a single connection per function instance.
 */
export async function query(text, params = []) {
  if (impl) return counted(() => impl(text, params))
  return connecting(noteQuery, (open) => open.query(text, params))
}

/**
 * Runs `fn` inside one BEGIN ... COMMIT. `fn` receives a `q(text, params)` function that
 * must be used for every statement in the transaction: the pool has one connection, so
 * calling `query()` inside `fn` would wait forever. If `fn` throws, the transaction is
 * rolled back and the error is rethrown. Resolves to whatever `fn` returns.
 */
export async function transaction(fn) {
  if (impl) {
    const run = implTail.then(async () => {
      const q = (text, params = []) => counted(() => impl(text, params))
      await q('BEGIN', [])
      try {
        const result = await fn(q)
        await q('COMMIT', [])
        return result
      } catch (err) {
        await q('ROLLBACK', []).catch(() => {})
        throw err
      }
    })
    implTail = run.catch(() => {})
    return run
  }
  const client = await connecting(noteConnect, (open) => open.connect())
  let broken = false
  try {
    await counted(() => client.query('BEGIN'))
    const result = await fn((text, params = []) => counted(() => client.query(text, params)))
    await counted(() => client.query('COMMIT'))
    return result
  } catch (err) {
    try {
      await counted(() => client.query('ROLLBACK'))
    } catch {
      broken = true
    }
    throw err
  } finally {
    client.release(broken || undefined)
  }
}

/** Tests only: replace the query implementation (e.g. PGlite). */
export function setQueryImpl(fn) {
  impl = fn
}
