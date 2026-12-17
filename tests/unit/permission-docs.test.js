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
    const prompt = readFileSync(join(ROOT, 'docs/operations/dispatcher-host-rules.md'), 'utf8')
    expect(prompt).toContain('PUSHED <sha> PR <n>')
    expect(prompt).toContain('BLOCKED <reason>')
    expect(prompt).toContain('Never add the label owner')
  })

  // Owner rules of 2026-12-03 (issue #731). A list item with its indented lines, found by its bold title.
  const read = (name) => readFileSync(join(ROOT, name), 'utf8').replace(/\s+/g, ' ')
  const rule = (title) => {
    const text = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8')
    const match = text.match(new RegExp(`^- \\*\\*${title}\\*\\*.*\\n(?:(?: {2,}.*)?\\n)*`, 'm'))
    return match ? match[0].replace(/\s+/g, ' ') : ''
  }
  const LOOPHOLE = /\b(unless|except when|if possible|when possible|should|may skip|skip|if he is|when he is|optional|usually|ask where it fits|ask if needed|ask at a good time)\b/i
  const EXCLUDED = 'an issue labelled `owner`, `held` or `parked`'
  const NO_GATE = 'never raises a limit and never skips a test'
  // One `## ` section of docs/operations/dispatcher-host-rules.md, with its whitespace collapsed.
  const dispatcherSection = (heading) => {
    const text = readFileSync(join(ROOT, 'docs/operations/dispatcher-host-rules.md'), 'utf8')
    const start = text.indexOf(`## ${heading}\n`)
    if (start === -1) throw new Error(`no "## ${heading}" section in docs/operations/dispatcher-host-rules.md`)
    const end = text.indexOf('\n## ', start + 1)
    return text.slice(start, end === -1 ? undefined : end).replace(/\s+/g, ' ')
  }

  // The owner-question note of dispatcher-host-rules.md (moved from the AGENTS.md "Talking to Shaked" and "Models" rules, 971b).
  const askNote = () => {
    const text = readFileSync(join(ROOT, 'docs/operations/dispatcher-host-rules.md'), 'utf8')
    const start = text.indexOf('- Owner questions (Shaked, 2026-12-03)')
    if (start === -1) throw new Error('no "Owner questions" note in docs/operations/dispatcher-host-rules.md')
    const end = text.indexOf('\n- ', start + 1)
    return text.slice(start, end === -1 ? undefined : end).replace(/\s+/g, ' ')
  }

  it('keep the rule that whatever waits for the owner is asked as a question in chat', () => {
    const ask = askNote()
    expect(ask).toContain('"If something waits for me, it should pop up an ask tool question, otherwise I don\'t know about it."')
    expect(ask).toContain('`AskUserQuestion`')
    expect(ask).toContain('in the turn the item starts to wait, one question per call')
    expect(ask).toContain('If the tool is missing, the question opens the chat reply.')
    expect(ask).toContain('posts `## Blocked on you` on its task issue and ends with `BLOCKED <reason>`')
    expect(ask).toContain('is a record, not the ask. There is no exception.')
    expect(ask).toContain('This rule adds no questions: what a session may decide alone, it still decides alone.')
    expect(ask).toContain('Note it in the Handoff, keep working; the dispatcher then asks Shaked')
    expect(ask).toContain('say so in the Handoff; the dispatcher then asks him')
    // Already in the child prompt's BLOCKED note: the answer line and the next-turn rule.
    expect(read('docs/operations/dispatcher-host-rules.md')).toContain('his answer is needed and what happens if he does not answer')
    expect(read('docs/operations/dispatcher-host-rules.md')).toContain('in its next turn, not on its next poll')
    const handoff = 'The dispatcher also asks, in its next turn, about any item a Handoff says only Shaked can do.'
    expect(read('docs/operations/dispatcher-host-rules.md')).toContain(handoff)
    expect('Skip it if he is away.').toMatch(LOOPHOLE)
    for (const soft of ['ask where it fits', 'ask if needed', 'ask at a good time', 'unless he is busy']) {
      expect(`We ${soft}.`).toMatch(LOOPHOLE)
    }
    expect(ask.replace(/"[^"]*"/g, '')).not.toMatch(LOOPHOLE)
    for (const name of ['docs/operations/permission-policy.md', 'docs/operations/dispatcher-host-rules.md']) {
      expect(read(name)).toContain('with the question tool (`AskUserQuestion`) in its next turn, not on its next poll')
    }
  })

  it('pin the two child-prompt sentences that the owner rules depend on', () => {
    const prompt = read('docs/operations/dispatcher-host-rules.md')
    expect(prompt).toContain('A slot stays empty only when none of that work exists, and the board health line says why.')
    expect(prompt).toContain('the first line says his answer is needed and what happens if he does not answer')
  })

  it('keep the rule that every free slot gets work', () => {
    const slots = `${rule('Use the whole queue')} ${dispatcherSection('Start and slots')}`
    expect(slots).toContain('"If you can run to the limit (5 now), make sure you are working on 5 tasks. There is no reason to wait."')
    expect(slots).toContain('keeps `MAX_SESSIONS` sessions busy')
    const order = ['a due item;',
      'a Ready task, by priority (Ready, as on the board: body has "Done when" and "Files", no `held`, `owner` or `parked` label, every "Depends on" issue closed, no open pull request, not paused);',
      'any other open task with no `held`, `owner` or `parked` label, whose dependencies are met and which needs no written yes from Shaked;',
      'a spec session (at most 2 at once);',
      'a speed-gate fix: an open task whose title says "Speed gate" and that has no open pull request.']
    const places = order.map((step, index) => slots.indexOf(`${index + 1}. ${step}`))
    expect(places.every((place) => place > 0)).toBe(true)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(slots).toContain('A slot stays empty only when none of the five exists, and then the board health line says why.')
    expect(slots).toContain('An item that waits for Shaked takes no slot and is never a reason to leave one empty.')
    expect(slots).toContain(`Never fill a slot with #391, with #165 before 2026-12-17, with ${EXCLUDED}, or with anything on the never-list.`)
    expect(slots).toContain(`Filling a slot ${NO_GATE}.`)
    const policy = read('docs/operations/permission-policy.md')
    expect(policy).toContain(`never fills a slot with \`#391\`, with \`#165\` before 2026-12-17, with ${EXCLUDED}, or with anything in section 3`)
    expect(policy).toContain(NO_GATE)
    expect(slots.replace(/"[^"]*"/g, '')).not.toMatch(LOOPHOLE)
    for (const name of ['docs/operations/permission-policy.md', 'docs/operations/dispatcher-host-rules.md']) {
      expect(read(name)).toContain('keeps `MAX_SESSIONS` sessions busy')
    }
  })
})

// The three files a dispatched session reads must agree on the merge, send_later and executor rules (#775).
describe('the dispatcher docs agree', () => {
  const DISPATCH_DOCS = ['AGENTS.md', 'docs/operations/dispatcher.md', 'docs/operations/dispatcher-child-prompt.md']
  const flat = (name) => readFileSync(join(ROOT, name), 'utf8').replace(/\s+/g, ' ')

  it('say that a session the dispatcher starts never merges', () => {
    expect(flat('AGENTS.md')).toContain('A session the dispatcher starts never merges')
    expect(flat('docs/operations/dispatcher.md')).toContain('A session the dispatcher starts never merges')
    expect(flat('docs/operations/dispatcher-child-prompt.md')).toContain('Never merge a pull request.')
  })

  it('never say that a task session or a dispatched session merges, unless the line also says never or not', () => {
    for (const name of DISPATCH_DOCS) {
      for (const line of readFileSync(join(ROOT, name), 'utf8').split('\n')) {
        if (/\b(task sessions?|child(?:ren)?|sessions? the dispatcher starts)\b[^.\n]*\bmerges?\b/i.test(line)) {
          expect(line, name).toMatch(/\bnever\b|\bnot\b/i)
        }
      }
    }
  })

  it('say that a task session never uses send_later', () => {
    for (const name of DISPATCH_DOCS) {
      expect(flat(name), name).toMatch(/never uses? `?send_later`?/i)
    }
  })

  it('name Haiku as the executor of every task, and no other executor except in the cleanup and weekly epics', () => {
    // The AGENTS.md "Models" sentence moved to the stack's model rule (child: haiku, 971b); dispatcher.md keeps its own.
    expect(flat('.claude/rules/stack-models.md')).toContain('child: haiku')
    expect(flat('docs/operations/dispatcher.md')).toContain('Haiku executes every task')
    for (const name of DISPATCH_DOCS) {
      for (const line of readFileSync(join(ROOT, name), 'utf8').split('\n')) {
        if (/\bexecutor\b[^.\n]{0,20}\b(Opus|Sonnet)\b/i.test(line)) expect(line, name).toMatch(/cleanup|weekly/i)
      }
    }
  })
})

// The dispatcher asks Shaked only about the kinds of choice listed in docs/operations/dispatcher-host-rules.md (#817). A test pins them.
describe('the dispatcher asks Shaked only about the listed kinds (#817)', () => {
  const text = readFileSync(join(ROOT, 'docs/operations/dispatcher-host-rules.md'), 'utf8')
  const start = text.indexOf('### What goes to Shaked\n')
  const rest = text.slice(start + 1)
  const block = start === -1 ? '' : text.slice(start, start + 1 + rest.search(/\n#{2,3} /))

  it('lists exactly these five kinds, in this order', () => {
    expect(start).toBeGreaterThan(-1)
    const kinds = block.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2).split(':')[0])
    expect(kinds).toEqual(['Money', 'Secrets and tokens', 'Deleting data', 'What users see or can do', 'Dated decisions'])
  })

  it('says that everything else is decided by the dispatcher, posted as a reversible DECISION, and not asked', () => {
    const flat = block.replace(/\s+/g, ' ')
    expect(flat).toContain('Everything else is the dispatcher\'s to decide')
    expect(flat).toContain('`[dispatcher] DECISION` comment that Shaked can reverse, and it does not ask')
  })
})
