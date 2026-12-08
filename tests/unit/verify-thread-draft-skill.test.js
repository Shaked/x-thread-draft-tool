// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The verify-thread-draft skill names real files, npm scripts and routes.
const SKILL = '.cursor/skills/verify-thread-draft/SKILL.md'
const text = existsSync(SKILL) ? readFileSync(SKILL, 'utf8') : ''
const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts

describe('verify-thread-draft skill', () => {
  it('has the front matter of a skill', () => {
    expect(text).toMatch(/^---\nname: verify-thread-draft\ndescription: .{40,}\n---\n/)
  })
  it('names real npm scripts and files', () => {
    for (const name of ['dev:api', 'dev']) expect(scripts[name], name).toBeTruthy()
    for (const file of ['scripts/ui-shot.mjs', 'scripts/dev-api.mjs', '.claude/skills/ui-debug/SKILL.md']) {
      expect(text).toContain(file)
      expect(existsSync(file), file).toBe(true)
    }
  })
  it('says how to sign in, send the origin and test a failed load', () => {
    for (const part of ['/api/dev/session', 'If-Match', 'origin', 'route.abort()']) expect(text).toContain(part)
  })
})
