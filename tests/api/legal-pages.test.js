// @vitest-environment node
// Implements #845 Task 1: /privacy and /terms are static HTML files, so a plain GET carries the legal text without JavaScript.
// Reads files only. No network.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')

// LOCK_TEXT, read from its source file (word for word, one copy).
function lockText(lang) {
  const block = read('src/components/LockNotice.jsx').split(`  ${lang}: {`)[1]
  const grab = (key) => new RegExp(`${key}: '((?:[^'\\\\]|\\\\.)*)'`).exec(block)[1].replace(/\\'/g, "'")
  return { short: grab('short'), details: grab('details') }
}

describe('/privacy and /terms are static pages (#845)', () => {
  const privacy = unescape(read('public/privacy.html'))
  const terms = unescape(read('public/terms.html'))

  it('the privacy page has the policy text and is not the SPA shell', () => {
    expect(privacy).toContain('Privacy Policy — X Thread Draft Tool')
    expect(privacy).toContain('Last updated: 6 December 2026.')
    expect(privacy).toContain('We never store, log, return, or audit your email address.')
    expect(privacy).not.toContain('id="root"')
    expect(privacy).not.toMatch(/<script/i)
  })

  it('the privacy page has the LOCK_TEXT sentences, English and Hebrew, in a Locked drafts section', () => {
    const at = privacy.indexOf('id="locked-drafts"')
    expect(at).toBeGreaterThan(0)
    for (const lang of ['en', 'he']) {
      const { short, details } = lockText(lang)
      expect(privacy.indexOf(short)).toBeGreaterThan(at)
      expect(privacy.indexOf(details)).toBeGreaterThan(at)
    }
    expect(privacy).toContain('טיוטות נעולות')
  })

  it('the terms page has the terms text and is not the SPA shell', () => {
    expect(terms).toContain('Terms of Service — X Thread Draft Tool')
    expect(terms).toContain('Last updated: 6 December 2026.')
    expect(terms).toContain('A suspended account cannot sign in with GitHub or X.')
    expect(terms).not.toContain('id="root"')
  })

  it('vercel.json rewrites /privacy and /terms before the catch-all, and the service worker leaves them alone', () => {
    const rewrites = JSON.parse(read('vercel.json')).rewrites.map((r) => r.source)
    const catchAll = rewrites.findIndex((s) => s.startsWith('/(('))
    expect(rewrites.indexOf('/privacy')).toBeGreaterThanOrEqual(0)
    expect(rewrites.indexOf('/privacy')).toBeLessThan(catchAll)
    expect(rewrites.indexOf('/terms')).toBeGreaterThanOrEqual(0)
    expect(rewrites.indexOf('/terms')).toBeLessThan(catchAll)
    expect(read('vite.config.js')).toMatch(/navigateFallbackDenylist: \[[^\]]*\/\^\\\/privacy\(\\\?\|\$\)\/[^\]]*\/\^\\\/terms\(\\\?\|\$\)\//)
  })
})
