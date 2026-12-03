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

const BANNED = /\b(send_later|send_message|fire_trigger|create_trigger)\b/g
const NEGATION = /\b(never|not|without|do not|don't)\b/i
// A list item under a heading that says "Never" is a prohibition when it opens with one of these words.
const PROHIBITION_ITEM = /^\s*(\d+\.|-)\s+(Using|Never|Not|Do not)\b/i

// The text of the sentence that comes before index: from the last ". ", "; ", "! " or "? " up to index.
function sentenceBefore(line, index) {
  const prefix = line.slice(0, index)
  const stops = [...prefix.matchAll(/[.;!?]\s/g)]
  const start = stops.length ? stops[stops.length - 1].index + 2 : 0
  return prefix.slice(start)
}

// A banned tool named in a sentence is allowed only when a negation word comes before it in that same sentence.
// Under a heading that contains "Never", a list item that opens with a prohibition word is allowed.
function findViolations(name, text) {
  const violations = []
  let underNever = false
  text.split('\n').forEach((line, index) => {
    const heading = line.match(/^#{1,6}\s+(.*)$/)
    if (heading) {
      underNever = /never/i.test(heading[1])
      return
    }
    for (const match of line.matchAll(BANNED)) {
      const allowed = NEGATION.test(sentenceBefore(line, match.index)) || (underNever && PROHIBITION_ITEM.test(line))
      if (!allowed) {
        violations.push(`${name} line ${index + 1}: a task session is told to use a banned tool`)
        break
      }
    }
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

  it('fails an affirmative sentence that names a banned tool after a negation in another sentence', () => {
    expect(findViolations('fake.md', 'Never sleep-poll. Schedule one wake-up with send_later and end the turn.\n'))
      .toHaveLength(1)
  })

  it('fails a bare instruction under a Never heading', () => {
    expect(findViolations('fake.md', '## Never\n\nUse send_later when no PR subscription exists.\n')).toHaveLength(1)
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
    expect(prompt).toContain('BLOCKED <reason>')
    expect(prompt).toContain('Never add the label owner')
  })
})
