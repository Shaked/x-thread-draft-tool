// @vitest-environment node
import { once } from 'node:events'
import net from 'node:net'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// The real pg pool against a small server that speaks the PostgreSQL protocol. The first `asleep` connections get no
// answer, as when Neon needs longer than the connect timeout to wake up.
const message = (type, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5)
  head.write(type)
  head.writeInt32BE(body.length + 4, 1)
  return Buffer.concat([head, body])
}
const READY = message('Z', Buffer.from('I'))
const ANSWERS = { P: message('1'), B: message('2'), D: message('n'), E: message('C', Buffer.from('SELECT 0\0')), S: READY }

let server, asleep, refuse, silentQueries, connections, statements, db

beforeEach(async () => {
  asleep = connections = statements = 0
  refuse = silentQueries = false
  server = net.createServer((socket) => {
    connections += 1
    const quiet = connections <= asleep
    let started = false
    let rest = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', (data) => {
      if (quiet) return
      rest = Buffer.concat([rest, data])
      if (!started) {
        started = true
        rest = rest.subarray(rest.readInt32BE(0))
        if (refuse) return socket.end(message('E', Buffer.from('SFATAL\0C28P01\0Mno\0\0')))
        socket.write(Buffer.concat([message('R', Buffer.alloc(4)), READY]))
      }
      while (rest.length >= 5 && rest.length > rest.readInt32BE(1)) {
        const type = String.fromCharCode(rest[0])
        rest = rest.subarray(rest.readInt32BE(1) + 1)
        if (type === 'P' || type === 'Q') statements += 1
        if (silentQueries) continue
        if (type === 'Q') socket.write(Buffer.concat([ANSWERS.E, READY]))
        else if (ANSWERS[type]) socket.write(ANSWERS[type])
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  vi.stubEnv('DATABASE_URL', `postgresql://user:pass@127.0.0.1:${server.address().port}/app`)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.resetModules()
  db = await import('../../server/db.js')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  server.close()
})

const reached = (read, n) => vi.waitFor(async () => {
  await new Promise(setImmediate)
  expect(read()).toBe(n)
})
const outcome = (promise) => promise.then(() => 'ok', (err) => err.message)

it.each([
  ['a statement', () => db.query('select $1::int', [1]), 1],
  ['a transaction', () => db.transaction((q) => q('select $1::int', [1])), 3]
])('%s is answered when the database wakes after the first connect timeout, and runs once', async (_, run, sent) => {
  asleep = 1
  const result = outcome(run())
  await reached(() => connections, 1)
  await vi.advanceTimersByTimeAsync(8000)
  expect(await result).toBe('ok')
  expect(connections).toBe(2)
  expect(statements).toBe(sent)
})

it('tries twice and no more when the database stays asleep', async () => {
  asleep = 9
  const result = outcome(db.query('select 1'))
  await reached(() => connections, 1)
  await vi.advanceTimersByTimeAsync(8000)
  await reached(() => connections, 2)
  await vi.advanceTimersByTimeAsync(8000)
  expect(await result).toMatch(/connection timeout/)
  expect(connections).toBe(2)
})

it('never sends a statement again when its answer is late', async () => {
  silentQueries = true
  const result = outcome(db.query('select $1::int', [1]))
  await reached(() => statements, 1)
  await vi.advanceTimersByTimeAsync(15000)
  expect(await result).toMatch(/Query read timeout/)
  expect(statements).toBe(1)
})

it('does not try again when the database refuses the connection', async () => {
  refuse = true
  expect(await outcome(db.query('select 1'))).toBe('no')
  expect(connections).toBe(1)
})
