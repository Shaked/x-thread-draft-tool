// @vitest-environment node
// Project skill links (#972 part c2): a link in a project skill must point at a file that exists.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

describe('project skill links', () => {
  it('every relative markdown link in a project skill points at a file that exists', () => {
    const skills = new URL('../../.claude/skills/', import.meta.url)
    for (const d of readdirSync(skills, { withFileTypes: true })) {
      if (!d.isDirectory() && !d.isSymbolicLink()) continue
      const file = new URL(`${d.name}/SKILL.md`, skills)
      let text
      try { text = readFileSync(file, 'utf8') } catch { continue }
      for (const m of text.matchAll(/\]\((?!https?:|#|mailto:)([^)\s#]+)(?:#[^)]*)?\)/g)) {
        expect(existsSync(new URL(m[1], file)), `${d.name}/SKILL.md links to ${m[1]}`).toBe(true)
      }
    }
  })
})
