// @vitest-environment node
// Host changelog lint (#972 part c1): the changelog rules moved from the reply-style plugin into scripts/changelog-lint.mjs.
// Copies of the plugin's changelog tests (same assertions; config objects stand in for the settings file), the golden fixtures,
// the baseline findings of the old plugin lint, the settings file, and the command line.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { CONFIG, lint, loadChangelogConfig } from '../../scripts/changelog-lint.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const LINT = join(ROOT, 'scripts', 'changelog-lint.mjs')
const FIXTURES = fileURLToPath(new URL('./fixtures/changelog-lint/', import.meta.url))
// The changelog Area list and jargon list as they were in the reply-style settings (A1, #972 part c1).
const A1_AREAS = ['Drafts', 'Editor', 'AI apps', 'Admin', 'Design', 'Speed', 'Security', 'Docs']
const A1_JARGON = ['master key', 'Preview', '503', 'sha', 'endpoint', 'migration']

// The rules each bad fixture must fail for.
const WANT = { 'bad-label': 'internal-label', 'bad-area': 'shape', 'bad-no-title': 'shape', 'bad-failure-news': 'changelog-news' }

const rules = (findings) => findings.map((f) => f.rule)
const unique = (findings) => [...new Set(findings.map((f) => f.rule))].sort()
/** A complete settings object with no areas, no jargon and no limit change: "an empty list accepts any one word". */
const open = (over = {}) => ({ areas: [], jargon: [], humans: ['you', 'your', 'the owner'], allowLines: [], maxLineLength: 160, ...over })

const roots = []
/** A temp folder with files (JSON objects are written as JSON). */
function makeDir(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'changelog-lint-test-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content))
  }
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('changelog lint: copies of the plugin tests', () => {
  it('changelogAreas: a list rejects other areas; an empty list accepts any one word', () => {
    const body = (area) => `# A title for a person\n- One short line.\nArea: ${area}\nLink: https://github.com/acme/sample-app/pull/34\n`
    const docs = open({ areas: ['Docs'] })
    expect(rules(lint(body('Editor'), docs))).toEqual(['shape'])
    expect(lint(body('Docs'), docs)).toEqual([])
    expect(lint(body('Editor'), open())).toEqual([])
    expect(rules(lint(body('AI apps'), open()))).toEqual(['shape'])
    // The repository's list: AI apps is one of its areas.
    expect(lint(body('AI apps'), CONFIG)).toEqual([])
  })

  it('changelogJargon: the title and first line may not use a listed word or name a failure; later lines and details may', () => {
    const body = (title, first, second = 'Other.') => `# ${title}\n- ${first}\n- ${second}\nArea: Docs\nLink: https://github.com/acme/sample-app/pull/34\n\n## Technical details\n\n503 on Preview.\n`
    const jargon = open({ jargon: ['master key', 'Preview'] })
    expect(rules(lint(body('Faster saves', 'The master key is new.'), jargon))).toEqual(['changelog-news'])
    expect(rules(lint(body('Master key saves', 'A draft opens sooner.'), jargon))).toEqual(['changelog-news'])
    expect(rules(lint(body('Faster saves', 'A preview of drafts.'), jargon))).toEqual([])
    expect(rules(lint(body('Faster saves', 'Writes on Preview are quick.'), jargon))).toEqual(['changelog-news'])
    expect(rules(lint(body('Faster saves', 'A draft opens sooner.', 'The master key is new.'), jargon))).toEqual([])
    expect(rules(lint(body('Faster saves', 'Writes failed with 503.'), open()))).toEqual(['changelog-news'])
    expect(rules(lint(body('Faster saves', 'Writes work now. An error is gone.'), open()))).toEqual(['changelog-news'])
    expect(rules(lint(body('Faster saves', 'The master key is new.'), open()))).toEqual([])
  })

  it('checks changelog entries by their own shape', () => {
    // The template with its two placeholders filled in passes; the other placeholders are plain text.
    const filled = readFileSync(join(ROOT, '.claude', 'reply-style-templates', 'changelog-entry.md'), 'utf8')
      .replace('Area: <one word from the Area list in docs/operations/changelog.md>', 'Area: Docs')
      .replace('Link: <the pull request address, starting with https://>', 'Link: https://x.test/pull/1')
    expect(lint(filled, CONFIG)).toEqual([])
    expect(rules(lint('# Faster saves\n- Fixed in #359 and `server/x.js`.', CONFIG))).toEqual(['shape', 'shape', 'internal-label'])
    expect(rules(lint('- No title line.', CONFIG))).toEqual(['shape', 'shape', 'shape', 'shape'])
  })

  it('a Use: line is a field, not one of the 1 to 5 lines: it feeds the owner message "Try it" line', () => {
    const five = '- One.\n- Two.\n- Three.\n- Four.\n- Five.\n'
    expect(lint(`# Faster saves\n${five}Use: Open a draft and press Share.\n\nArea: Speed\nLink: https://x.test/pull/2\n`, CONFIG)).toEqual([])
    expect(lint(`# Faster saves\nUse: Open a draft; the error is gone.\n- A draft opens sooner.\n\nArea: Speed\nLink: https://x.test/pull/2\n`, CONFIG)).toEqual([])
  })

  it('checks the changelog Area and Link lines, and skips the Technical details part', () => {
    const entry = (area, link, extra = '') => `# Faster saves\n- A draft opens sooner.\n\nArea: ${area}\nLink: ${link}\n${extra}`
    expect(rules(lint(entry('Speed', 'https://x.test/pull/2'), CONFIG))).toEqual([])
    expect(rules(lint(entry('Billing', 'https://x.test/pull/2'), CONFIG))).toEqual(['shape'])
    expect(rules(lint(entry('Speed', 'http://x.test/pull/2'), CONFIG))).toEqual(['shape'])
    expect(rules(lint('# Faster saves\n- A draft opens sooner.\nArea: Speed\nLink: https://x.test/pull/2\nArea: Docs\n', CONFIG))).toEqual(['shape'])
    // Labels and code below the heading are not checked.
    expect(rules(lint(entry('Speed', 'https://x.test/pull/2', '\n## Technical details\n\nFixed T7 in `server/x.js`.\n'), CONFIG))).toEqual([])
  })
})

describe('changelog lint: golden fixtures', () => {
  const files = readdirSync(FIXTURES).sort()

  it('has one good fixture and one bad fixture for each named rule', () => {
    expect(files.filter((f) => f.startsWith('good-'))).toEqual(['good-1.md'])
    expect(files.filter((f) => f.startsWith('bad-')).map((f) => f.replace(/\.md$/, '')).sort()).toEqual(Object.keys(WANT).sort())
  })

  it('every good fixture passes', () => {
    for (const f of files.filter((n) => n.startsWith('good-'))) expect(lint(readFileSync(join(FIXTURES, f), 'utf8'), CONFIG), f).toEqual([])
  })

  it('every bad fixture fails for exactly its named rule', () => {
    for (const f of files.filter((n) => n.startsWith('bad-'))) {
      const want = [WANT[f.replace(/\.md$/, '')]].flat().sort()
      expect(unique(lint(readFileSync(join(FIXTURES, f), 'utf8'), CONFIG)), f).toEqual(want)
    }
  })
})

describe('changelog lint: baseline', () => {
  // The findings the reply-style plugin's `--kind=changelog` gave for each entry and fixture before this file replaced it.
  // A changed rule or setting must keep these findings, or the baseline is changed in the same pull request with a reason.
  const BASELINE = JSON.parse(readFileSync(join(FIXTURES, 'baseline.json'), 'utf8'))

  it('every entry gives the findings in baseline.json', () => {
    expect(Object.keys(BASELINE).length).toBeGreaterThan(5)
    for (const [path, findings] of Object.entries(BASELINE)) {
      const text = readFileSync(join(ROOT, path), 'utf8')
      expect(lint(text, CONFIG), path).toEqual(findings)
    }
  })

  it('the baseline names only files that exist', () => {
    for (const path of Object.keys(BASELINE)) expect(existsSync(join(ROOT, path)), path).toBe(true)
  })
})

describe('changelog lint: settings file', () => {
  it('.claude/changelog.json has exactly the five keys', () => {
    const file = JSON.parse(readFileSync(join(ROOT, '.claude', 'changelog.json'), 'utf8'))
    expect(Object.keys(file).sort()).toEqual(['allowLines', 'areas', 'humans', 'jargon', 'maxLineLength'])
  })

  it('areas and jargon equal the lists A1 kept (the reply-style settings before the stack)', () => {
    expect(CONFIG.areas).toEqual(A1_AREAS)
    expect(CONFIG.jargon).toEqual(A1_JARGON)
  })

  it('loads the settings from a file, and names the file and the key when it is broken', () => {
    const good = makeDir({ 'changelog.json': { areas: ['Docs'], jargon: [], humans: ['you'], allowLines: [], maxLineLength: 100 } })
    expect(loadChangelogConfig(join(good, 'changelog.json'))).toEqual({ areas: ['Docs'], jargon: [], humans: ['you'], allowLines: [], maxLineLength: 100 })
    const file = (content) => join(makeDir({ 'changelog.json': content }), 'changelog.json')
    const base = { areas: [], jargon: [], humans: [], allowLines: [], maxLineLength: 160 }
    expect(() => loadChangelogConfig(join(makeDir(), 'missing.json'))).toThrow(/missing\.json/)
    expect(() => loadChangelogConfig(file('{ not json'))).toThrow(/is not valid JSON/)
    expect(() => loadChangelogConfig(file({ ...base, areas: 'Docs' }))).toThrow(/"areas"/)
    expect(() => loadChangelogConfig(file({ ...base, jargon: [1] }))).toThrow(/"jargon"/)
    expect(() => loadChangelogConfig(file({ ...base, allowLines: ['('] }))).toThrow(/"allowLines"/)
    expect(() => loadChangelogConfig(file({ ...base, maxLineLength: 0 }))).toThrow(/"maxLineLength"/)
    expect(() => loadChangelogConfig(file({ ...base, extra: 1 }))).toThrow(/"extra"/)
    const withoutHumans = { areas: [], jargon: [], allowLines: [], maxLineLength: 160 }
    expect(() => loadChangelogConfig(file(withoutHumans))).toThrow(/"humans" is missing/)
  })
})

describe('changelog lint: command line', () => {
  const run = (args, cwd = ROOT) => spawnSync(process.execPath, [LINT, ...args], { cwd, encoding: 'utf8' })

  it('exits 0 for a clean entry, 1 with findings, and 2 for a missing file', () => {
    const good = run([join(FIXTURES, 'good-1.md')])
    expect(good.status, good.stdout + good.stderr).toBe(0)
    const bad = run([join(FIXTURES, 'bad-area.md')])
    expect(bad.status).toBe(1)
    expect(bad.stdout).toMatch(/^line 4: shape: Area must be one of: /m)
    const missing = run([join(FIXTURES, 'no-such-file.md')])
    expect(missing.status).toBe(2)
  })

  it('exits 2 with the file and key named when the settings file is broken', () => {
    const cwd = makeDir({ '.claude/changelog.json': { areas: 'Docs', jargon: [], humans: [], allowLines: [], maxLineLength: 160 } })
    const result = run([join(FIXTURES, 'good-1.md')], cwd)
    expect(result.status).toBe(2)
    expect(result.stderr).toMatch(/\.claude\/changelog\.json/)
    expect(result.stderr).toMatch(/"areas"/)
  })
})
