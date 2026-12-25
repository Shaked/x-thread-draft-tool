// @vitest-environment node
// End to end: the app saves and reads a draft in a database over real TLS, with an address like Neon's (`sslmode=require`).
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { makeCertificate, startTlsPostgres } from './helpers/tls-postgres.js'

const APP = fileURLToPath(new URL('./helpers/save-and-read-draft.mjs', import.meta.url))
let dir
let pg
let good
let otherHost
const servers = []

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xt-db-tls-'))
  good = makeCertificate(dir, 'localhost')
  otherHost = makeCertificate(dir, 'db.example.com')
  pg = new PGlite({ loadDataDir: new Blob([await readFile(inject('pgliteSnapshot'))]) })
  await pg.waitReady
})

afterAll(async () => {
  await Promise.all(servers.map((server) => server.close()))
  await pg?.close()
  await rm(dir, { recursive: true, force: true })
})

/** Runs the app against a server with `certificate`; the app trusts only `trusted`. */
async function runApp({ certificate, trusted }) {
  const server = await startTlsPostgres({ ...certificate, pg })
  servers.push(server)
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [APP], {
    timeout: 4000, // below the test's own 5 s, so an app that hangs is stopped and the clean-up runs
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: `postgresql://app:db-password@localhost:${server.port}/app?sslmode=require`,
      SESSION_SECRET: 'test-session-secret-0123456789-abcdefghijklmnop',
      PUBLIC_APP_URL: 'https://app.test',
      METRICS_DISABLED: '1',
      ...(trusted ? { NODE_EXTRA_CA_CERTS: trusted.certFile } : {})
    }
  })
  return { result: JSON.parse(stdout.trim().split('\n').at(-1)), stderr, seen: server.seen }
}

// Side by side: each run is a process of its own.
describe.concurrent('the database connection, end to end over TLS', () => {
  it('saves a draft and reads it back, and writes no SSL warning to the error log', async ({ expect }) => {
    const { result, stderr, seen } = await runApp({ certificate: good, trusted: good })
    expect(result).toEqual({ saved: 201, read: 200, title: 'Saved over TLS', text: 'hello' })
    expect(seen).toEqual({ tlsRequests: 1, passwords: ['db-password'] })
    expect(stderr).not.toMatch(/SSL modes|SECURITY WARNING/)
  })

  it.each([
    ['nobody trusts', 'DEPTH_ZERO_SELF_SIGNED_CERT', () => ({ certificate: good })],
    ['belongs to another host', 'ERR_TLS_CERT_ALTNAME_INVALID', () => ({ certificate: otherHost, trusted: otherHost })]
  ])('refuses a server whose certificate %s, before the password is sent', async (_name, error, setup) => {
    const { result, seen } = await runApp(setup())
    expect(result).toEqual({ error })
    expect(seen).toEqual({ tlsRequests: 1, passwords: [] })
  })
})
