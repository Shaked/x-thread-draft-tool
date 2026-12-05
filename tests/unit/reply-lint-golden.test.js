// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RULES, lint } from '../../scripts/reply-lint.mjs'

// Golden fixtures (#486): every template kind has a good example that passes and bad examples that fail
// for exactly the rules named in WANT (the file name maps to its rule there). A kind without fixtures, or a bad fixture without a named rule, fails here.
const GOLDEN = new URL('./fixtures/reply-lint/golden/', import.meta.url)
// The plugin's five templates, and this repo's project templates (listed in .claude/agent-kit.json under extraTemplates).
const PLUGIN_TEMPLATES = new URL('../../plugins/reply-style/skills/reply-style/templates/', import.meta.url)
const PROJECT_TEMPLATES = new URL('../../.claude/reply-style-templates/', import.meta.url)
// The task janitor's two templates (plugins/task-janitor), which the janitor skill lists.
const JANITOR_TEMPLATES = new URL('../../plugins/task-janitor/skills/task-janitor/templates/', import.meta.url)
const templateFiles = (dir) => readdirSync(dir).filter((n) => n.endsWith('.md'))
const KIND_OF_TEMPLATE = { 'changelog-entry': 'changelog', 'telegram-message': 'telegram' }
const options = (kind) => (kind === 'changelog' || kind === 'telegram' || kind === 'question' ? { kind } : { template: true })
const WANT = {
  'status-report': {
    'bad-missing-heading': 'headings', 'bad-loose-label': ['loose-label', 'headings'], 'bad-wrong-order': 'headings',
    'bad-bare-label': 'bare-label', 'bad-unchanged': 'unchanged', 'bad-empty-details': 'empty-details',
    'bad-no-evidence': 'evidence', 'bad-steps-count': 'steps', 'bad-session-link': 'session-link',
    'bad-tldr': 'tldr', 'bad-long-line': 'long-line', 'bad-jargon': 'jargon'
  },
  handoff: { 'bad-session-link': 'session-link', 'bad-follow-up-no-issue': 'follow-up-issue', 'bad-loose-label': ['loose-label', 'headings'], 'bad-missing-heading': 'headings', 'bad-bare-label': 'bare-label', 'bad-wrong-order': 'headings' },
  'owner-question': { 'bad-letter-options': 'option-letters', 'bad-loose-label': ['loose-label', 'headings'], 'bad-missing-heading': 'headings', 'bad-blocked-machine': 'blocked', 'bad-no-default': 'no-default' },
  'owner-action': { 'bad-loose-label': ['loose-label', 'headings'], 'bad-steps-count': 'steps', 'bad-slop': 'slop' },
  incident: { 'bad-loose-label': ['loose-label', 'headings'], 'bad-emoji': 'emoji', 'bad-missing-heading': 'headings' },
  telegram: { 'bad-no-emoji-headline': 'shape', 'bad-empty-section': 'empty-section', 'bad-too-long': 'shape', 'bad-no-app-name': 'app-name' },
  changelog: {
    'bad-label': 'internal-label', 'bad-area': 'shape', 'bad-no-title': 'shape',
    'bad-old-entry': 'changelog-news', 'bad-jargon': 'changelog-news', 'bad-failure-news': 'changelog-news'
  },
  'janitor-summary': { 'bad-missing-heading': 'headings', 'bad-bare-label': 'bare-label', 'bad-session-link': 'session-link' },
  // The status board (#499): its good fixture is the golden output of scripts/status-board.mjs (tests/unit/status-board.test.js).
  'status-board': { 'bad-blocked-group': 'blocked', 'bad-waiting-you': 'waiting-human', 'bad-bare-label': 'bare-label', 'bad-steps-count': 'steps', 'bad-session-link': 'session-link' },
  // A question asked with the question tool (#797, #817): the hook lints its text as kind question. good-1, good-2 and good-3 pass.
  // bad-claim-question is the question about the CLAIM comment as the dispatcher posted it (#817): a form, a link, no question mark.
  // bad-shaked-example is the question from #777 as Shaked sent it, on one line.
  // good-4 and good-5 are the two real questions #828 found refused (a "What is wrong" question, a question ending in `?"`); they pass.
  // good-6 (a period inside quoted text) and good-7 (`?"` followed by more text) pass; bad-label-lowercase and bad-answer-needed-caps are label variants in any letter case.
  // bad-label-what-is-wrong has a label line; bad-label-default-line has a "Risk:" label in front of the default line;
  // bad-label-question has a label line that ends in "?"; bad-option-link has an issue link in an option (#828).
  question: {
    'bad-bare-label': 'bare-label', 'bad-jargon': 'jargon', 'bad-letter-options': 'option-letters', 'bad-long-question': 'long-question',
    'bad-no-default': 'no-default', 'bad-option-effect': 'option-effect', 'bad-question-start': 'question-start',
    'bad-question-mark': 'question-mark', 'bad-question-link': 'question-link', 'bad-fill-in-label': 'fill-in-label',
    'bad-label-what-is-wrong': 'fill-in-label', 'bad-label-default-line': 'fill-in-label', 'bad-label-question': 'fill-in-label',
    'bad-label-lowercase': 'fill-in-label', 'bad-answer-needed-caps': 'fill-in-label', 'bad-option-link': 'question-link',
    'bad-claim-question': ['bare-label', 'fill-in-label', 'long-line', 'long-question', 'option-effect', 'question-link', 'question-mark'],
    'bad-shaked-example': ['bare-label', 'long-line', 'no-default', 'question-link', 'question-mark', 'question-start']
  }
}
// `question` is not a template: its fixtures are the questions the question-tool hook lints (#797).
const kinds = [...templateFiles(PLUGIN_TEMPLATES), ...templateFiles(PROJECT_TEMPLATES), ...templateFiles(JANITOR_TEMPLATES)].map((f) => {
  const name = f.replace(/\.md$/, '')
  return KIND_OF_TEMPLATE[name] || name
}).concat('question')
const files = (kind) => readdirSync(new URL(`${kind}/`, GOLDEN)).filter((f) => f.endsWith('.md'))
const text = (kind, file) => readFileSync(new URL(`${kind}/${file}`, GOLDEN), 'utf8')

describe('reply-lint golden fixtures', () => {
  it('every template file has a fixture folder with a good and a bad fixture, and a WANT entry', () => {
    expect(kinds.length).toBeGreaterThan(0)
    for (const kind of kinds) {
      expect(existsSync(new URL(`${kind}/`, GOLDEN)), `template ${kind} has no fixtures folder`).toBe(true)
      expect(WANT[kind], `template ${kind} has no WANT entry`).toBeTruthy()
      const names = files(kind)
      expect(names.some((f) => f.startsWith('good-')), `${kind} has no good fixture`).toBe(true)
      expect(names.some((f) => f.startsWith('bad-')), `${kind} has no bad fixture`).toBe(true)
    }
  })

  describe.each(kinds)('%s', (kind) => {
    it('good fixtures pass', () => {
      for (const f of files(kind).filter((n) => n.startsWith('good-'))) expect(lint(text(kind, f), options(kind)), f).toEqual([])
    })
    it('every bad fixture has a named rule and fails for it', () => {
      const bad = files(kind).filter((n) => n.startsWith('bad-'))
      for (const f of bad) {
        const want = WANT[kind]?.[f.replace(/\.md$/, '')]
        expect(want, `${kind}/${f} has no rule in WANT`).toBeTruthy()
        // Exactly the named rules: a bad fixture is a one-change copy of its good one. Naming a rule twice is
        // allowed for the loose label, because it forces the heading check too.
        const found = [...new Set(lint(text(kind, f), options(kind)).map((x) => x.rule))].sort()
        expect(found, `${kind}/${f}`).toEqual([want].flat().sort())
      }
      expect(bad.map((f) => f.replace(/\.md$/, '')).sort()).toEqual(Object.keys(WANT[kind]).sort())
    })
  })

  it('every lint rule has a bad fixture that fails for it', () => {
    const covered = new Set(Object.values(WANT).flatMap((k) => Object.values(k).flat()))
    for (const rule of RULES) expect(covered.has(rule), `rule ${rule} has no failing fixture`).toBe(true)
  })

  it('RULES lists exactly the rule names the lint reports', () => {
    const source = readFileSync(new URL('../../plugins/reply-style/scripts/reply-lint.mjs', import.meta.url), 'utf8')
    const used = new Set([...source.matchAll(/\badd\([^,()]+,\s*'([a-z-]+)'/g)].map((m) => m[1]))
    expect([...used].sort()).toEqual([...RULES].sort())
  })

  it('the skill lists every rule in "Before you send" and every plugin template; every project template is in agent-kit.json', () => {
    const skill = readFileSync(new URL('../../.claude/skills/reply-style/SKILL.md', import.meta.url), 'utf8')
    const before = skill.split('## Before you send')[1]?.split(/\n## /)[0] ?? ''
    for (const f of templateFiles(PLUGIN_TEMPLATES)) expect(skill.includes(`templates/${f}`), `${f} is not in the skill`).toBe(true)
    const extra = Object.values(JSON.parse(readFileSync(new URL('../../.claude/agent-kit.json', import.meta.url), 'utf8'))['reply-style'].extraTemplates)
    for (const f of templateFiles(PROJECT_TEMPLATES)) expect(extra, `${f} is not in extraTemplates`).toContain(`.claude/reply-style-templates/${f}`)
    const janitorSkill = readFileSync(new URL('../../plugins/task-janitor/skills/task-janitor/SKILL.md', import.meta.url), 'utf8')
    for (const f of templateFiles(JANITOR_TEMPLATES)) expect(janitorSkill.includes(`templates/${f}`), `${f} is not in the task-janitor skill`).toBe(true)
    for (const path of extra) expect(existsSync(new URL(`../../${path}`, import.meta.url)), `${path} is listed but missing`).toBe(true)
    for (const rule of RULES) expect(before.includes(`\`${rule}\``), `rule ${rule} is not in "Before you send"`).toBe(true)
  })

  it('a Details section that holds only a fenced block is not empty (Codex finding on #487)', () => {
    const base = text('status-report', 'good-1.md')
    expect(lint(`${base}\n## Details\n\`\`\`\nnpm run test:unit\n\`\`\`\n`, { template: true })).toEqual([])
  })

  it.each(['**Done**: x', '*Done:* x', '1. **Done:** x', '> **Done:** x', '- **Not done:** y', '**Done**'])('flags the loose label %s', (line) => {
    expect(lint(line).map((f) => f.rule)).toContain('loose-label')
  })

  it('loose bold labels fail even without --template (a chat reply with no headings)', () => {
    const reply = '**Done:** shipped.\n**Not done:** the prompt.\n**Blocked on you:** nothing.\n'
    const rules = lint(reply).map((f) => f.rule)
    expect(rules).toContain('loose-label')
    expect(rules).toContain('headings')
  })

  it.each(['Item: ', 'Context: ', 'Risk: ', 'Your answer is needed; ', 'What is wrong for you: '])('refuses a question line that opens with the form label "%s" (#817)', (label) => {
    const lines = text('question', 'good-2.md').split('\n')
    lines[1] = label + lines[1]
    expect(lint(lines.join('\n'), { kind: 'question' }).map((f) => f.rule)).toContain('fill-in-label')
  })

  it('shows six owner questions in the skill (three good, three bad), each the same text as its fixture, with the right verdict (#817)', () => {
    const skill = readFileSync(new URL('../../.claude/skills/reply-style/SKILL.md', import.meta.url), 'utf8')
    const section = skill.split('\n## Owner questions\n')[1]?.split(/\n## /)[0] ?? ''
    const blocks = [...section.matchAll(/^### (Good|Bad)\b[^\n]*\n+```text\n([\s\S]*?)\n```/gm)].map((m) => ({ kind: m[1], text: m[2].trim() }))
    expect(blocks.filter((b) => b.kind === 'Good')).toHaveLength(3)
    expect(blocks.filter((b) => b.kind === 'Bad')).toHaveLength(3)
    for (const b of blocks) {
      const rules = lint(b.text, { kind: 'question' }).map((f) => f.rule)
      if (b.kind === 'Good') expect(rules, b.text).toEqual([])
      else expect(rules.length, b.text).toBeGreaterThan(0)
    }
    const fixtures = ['good-1', 'good-2', 'good-3', 'bad-claim-question', 'bad-shaked-example', 'bad-no-default'].map((n) => text('question', `${n}.md`).trim())
    expect(blocks.map((b) => b.text).sort()).toEqual(fixtures.sort())
  })
})
