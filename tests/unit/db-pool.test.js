// @vitest-environment node
import pg from 'pg'
import { attachDatabasePool } from '@vercel/functions'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { poolOptions } from '../../server/db.js'

describe('database pool options', () => {
  it('keeps one connection, idle for 60 s, and leaves the two timeouts unchanged', () => {
    const options = poolOptions()
    expect(options.max).toBe(1)
    expect(options.idleTimeoutMillis).toBe(60000)
    expect(options.connectionTimeoutMillis).toBe(8000)
    expect(options.query_timeout).toBe(15000)
  })

  it('is accepted by attachDatabasePool on a real pg pool (no connection is opened)', async () => {
    const pool = new pg.Pool(poolOptions())
    expect(() => attachDatabasePool(pool)).not.toThrow()
    await pool.end()
  })

  describe('TLS mode of the database address', () => {
    const base = 'postgresql://user:pass@db.example.com/app'
    const optionsFor = (url) => {
      vi.stubEnv('DATABASE_URL', url)
      return poolOptions()
    }
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
    })

    it.each(['prefer', 'require', 'verify-ca'])('asks for verify-full instead of %s, with full checks and no pg warning', (mode) => {
      const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
      const options = optionsFor(`${base}?sslmode=${mode}&channel_binding=require`)
      expect(options.connectionString).toBe(`${base}?sslmode=verify-full&channel_binding=require`)
      // {} means Node's defaults: the certificate and the host name are both checked.
      expect(new pg.Client(options).connectionParameters.ssl).toEqual({})
      expect(warn).not.toHaveBeenCalled()
    })

    it.each([
      base,
      `${base}?sslmode=disable`,
      `${base}?sslmode=no-verify`,
      `${base}?sslmode=verify-full`,
      `${base}?uselibpqcompat=true&sslmode=require`,
      `${base}?sslmode=require&uselibpqcompat=true`
    ])('leaves %s as it is', (url) => {
      expect(optionsFor(url).connectionString).toBe(url)
    })
  })
})
