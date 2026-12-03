// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Task-facing docs: the repository instructions and every operations doc a task session reads.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const TASK_DOCS = ['AGENTS.md', ...readdirSync(join(ROOT, 'docs/operations'))
  .filter((name) => name.endsWith('.md'))
  .map((name) => `docs/operations/${name}`)]

const BANNED = /\b(send_later|send_message|fire_trigger|create_trigger)\b/
const NEGATED = /\b(never|not|no|don't|do not|must not|without)\b/i

// A line is a violation when it names a banned tool and does not say "never" or "do not" about it.
// Lines under a heading that contains "Never" are a list of prohibitions and are skipped.
function findViolations(name, text) {
  const violations = []
  let underNever = false
  text.split('\n').forEach((line, index) => {
    const heading = line.match(/^#{1,6}\s+(.*)$/)
    if (heading) underNever = /never/i.test(heading[1])
    if (underNever || !BANNED.test(line) || NEGATED.test(line)) return
    violations.push(`${name} line ${index + 1}: a task session is told to use a banned tool`)
  })
  return violations
}

describe('findViolations (fake data)', () => {
  it('flags an affirmative instruction to use a banned tool', () => {
    const text = '# Steps\n\nUse send_later to check again in an hour.\n'
    expect(findViolations('fake.md', text)).toEqual(['fake.md line 3: a task session is told to use a banned tool'])
  })

  it('accepts a negated mention', () => {
    expect(findViolations('fake.md', 'Do not use send_message for updates.\n')).toEqual([])
    expect(findViolations('fake.md', 'Never use create_trigger.\n')).toEqual([])
  })

  it('skips a list under a Never heading', () => {
    expect(findViolations('fake.md', '## Never\n\n14. Using fire_trigger from a task session.\n')).toEqual([])
  })
})

describe('task-facing docs', () => {
  it('never tell a task session to use send_later, send_message, fire_trigger or create_trigger', () => {
    const findings = TASK_DOCS.flatMap((name) => findViolations(name, readFileSync(join(ROOT, name), 'utf8')))
    expect(findings).toEqual([])
  })

  it('give the dispatcher child prompt the exact last-line formats', () => {
    const prompt = readFileSync(join(ROOT, 'docs/operations/dispatcher-child-prompt.md'), 'utf8')
    expect(prompt).toContain('PUSHED <sha> PR <n>')
    expect(prompt).toContain('BLOCKED <one sentence>')
    expect(prompt).toContain('Never add the label owner')
  })
})
