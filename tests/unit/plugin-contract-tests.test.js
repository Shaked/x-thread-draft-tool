// @vitest-environment node
// This repository's contract-tests rules. The method is the contract-tests skill of contract-tests@shaked-plugins
// (the shared stack, Shaked/ai). This repository's own skill keeps the owner rules and this app's protocol values.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PROJECT_SKILL = '.claude/skills/e2e-contract-tests.md'
const read = (path) => readFileSync(`${ROOT}${path}`, 'utf8')

describe('this repository keeps its own rules and names the shared method', () => {
  const project = read(PROJECT_SKILL)

  it('names the contract-tests skill of contract-tests@shaked-plugins, and enabledPlugins turns it on', () => {
    expect(project).toContain('contract-tests@shaked-plugins')
    expect(JSON.parse(read('.claude/settings.json')).enabledPlugins['contract-tests@shaked-plugins']).toBe(true)
  })

  it('keeps the owner rules and this repository\'s helpers', () => {
    expect(project).toMatch(/## Owner rules \(non-negotiable\)/)
    expect(project).toMatch(/The app calls no LLM and has no opt-in LLM path/)
    expect(project).toContain('server/router.js')
    expect(project).toContain('tests/api/helpers/db.js')
  })

  it('keeps this app\'s protocol values that real clients depend on', () => {
    for (const word of ['S256', 'none', 'metadata document', '{error, error_description}', 'JSON-RPC', 'invalid_grant', 'cache-control: no-store', 'state', 'iss', '401']) {
      expect(project).toContain(word)
    }
  })
})
