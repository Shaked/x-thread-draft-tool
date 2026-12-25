// @vitest-environment node
// Task 22 (docs/plans/hardening-finish.md): only main and the stable preview branch deploy.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const config = JSON.parse(readFileSync('vercel.json', 'utf8'))

// Copied from main so a change to the build or routing shows up here.
const MAIN_BUILD_COMMAND =
  'node scripts/migrate.mjs && npm run build'
// Task 7.5 adds the .well-known rewrite for the OAuth metadata URLs (plan 7.5). Any other route change still fails here.
const MAIN_REWRITES = [
  { source: '/api/:path*', destination: '/api/handler?__path=:path*' },
  { source: '/.well-known/:path*', destination: '/api/handler?__path=.well-known/:path*' },
  // #845: the two legal pages are static files, so a plain GET carries their text; they come before the catch-all.
  { source: '/privacy', destination: '/privacy.html' },
  { source: '/terms', destination: '/terms.html' },
  // #853: the trailing-slash spellings open the same static pages.
  { source: '/privacy/', destination: '/privacy.html' },
  { source: '/terms/', destination: '/terms.html' },
  // A missing /assets file is a 404, never the page: a phone that installs a build while the next one goes live would save the page as a script.
  { source: '/((?!api/|assets/).*)', destination: '/index.html' },
]

describe('vercel.json deployment rules', () => {
  it('deploys only the stable preview branch among claude/*, codex/* and dependabot/* branches', () => {
    expect(config.git).toEqual({
      deploymentEnabled: {
        'claude/**': false,
        'codex/**': false,
        'dependabot/**': false,
        'claude/lucid-sagan-bbciuo': true,
      },
    })
  })

  it('keeps the build command and rewrites unchanged from main', () => {
    expect(config.buildCommand).toBe(MAIN_BUILD_COMMAND)
    expect(config.rewrites).toEqual(MAIN_REWRITES)
  })
})
