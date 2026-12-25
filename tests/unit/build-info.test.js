// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildInfo, posthogAddress } from '../../scripts/build-info.mjs'

const now = new Date('2026-11-17T14:02:03.000Z')
const migrations = ['001_init.sql', '008_revoked_sessions.sql', '007_share_expiry.sql', 'notes.txt']

describe('buildInfo', () => {
  it('prefers the Vercel sha over git, uses the newest migration and the build time', () => {
    const info = buildInfo({ env: { VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) }, now, gitHead: 'b'.repeat(40), migrations })
    expect(info).toEqual({ commit: 'a'.repeat(40), deployed_at: '2026-11-17T14:02:03.000Z', schema: '008_revoked_sessions' })
  })

  it('falls back to the git head', () => {
    expect(buildInfo({ env: {}, now, gitHead: 'c'.repeat(40), migrations }).commit).toBe('c'.repeat(40))
  })

  it('gives nulls when nothing is known and has no other keys', () => {
    const info = buildInfo({ now })
    expect(info).toEqual({ commit: null, deployed_at: '2026-11-17T14:02:03.000Z', schema: null })
  })
})

describe('posthogAddress', () => {
  it('finds the address that the server reports to in .env.production, and gives null outside a production build or when a part is missing', () => {
    const text = readFileSync('.env.production', 'utf8')
    expect(posthogAddress(text, { VERCEL_ENV: 'production' })).toEqual({ host: 'https://us.i.posthog.com', key: expect.stringMatching(/^phc_/) })
    for (const env of [undefined, { VERCEL_ENV: 'preview' }]) expect(posthogAddress(text, env)).toBeNull()
    expect(posthogAddress('VITE_POSTHOG_HOST=https://us.i.posthog.com', { VERCEL_ENV: 'production' })).toBeNull()
  })
})
