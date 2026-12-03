// @vitest-environment node
// Plugin metrics (task #453, M8 of the central metrics plan): the config script with golden fixtures, the skills'
// shape, and a copy of the plugin folder alone (what the plugin cache holds) run in a temp project.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { CAUSES, check } from '../../plugins/metrics/scripts/finding-check.mjs'
import { ConfigError, loadMetricsConfig, missingKeys } from '../../plugins/metrics/scripts/metrics-config.mjs'

const PLUGIN = fileURLToPath(new URL('../../plugins/metrics/', import.meta.url))
const FIXTURES = join(PLUGIN, 'fixtures', 'config')
const SKILLS = join(PLUGIN, 'skills')
const SAMPLE = { app: 'Sample app', repo: 'acme/sample-app', siteUrl: 'https://sample-app.example.com', ingestUrl: 'https://sample-app.example.com/api/ops/events' }

// What each bad fixture must report: a ConfigError that names this text, or the keys that stay missing.
const WANT_ERROR = { 'bad-http.json': /metrics\.siteUrl.*https/, 'bad-repo.json': /metrics\.repo.*owner\/name/, 'bad-app-type.json': /metrics\.app.*non-empty string/ }
const WANT_MISSING = { 'bad-missing-ingest.json': ['ingestUrl'] }

const roots = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A temp project with a `.git` folder and the given `.claude/agent-kit.json` text. */
function project(text) {
  const root = mkdtempSync(join(tmpdir(), 'metrics-test-'))
  roots.push(root)
  mkdirSync(join(root, '.git'))
  if (text !== undefined) {
    mkdirSync(join(root, '.claude'))
    writeFileSync(join(root, '.claude', 'agent-kit.json'), text)
  }
  return root
}

const fixture = (name) => readFileSync(join(FIXTURES, name), 'utf8')
const load = (text) => loadMetricsConfig({ cwd: project(text), env: {} })

describe('golden config fixtures (sample project acme/sample-app)', () => {
  it('every fixture is either good, or listed in this test with what it must report', () => {
    const bad = readdirSync(FIXTURES).filter((f) => f.startsWith('bad-')).sort()
    expect(bad).toEqual([...Object.keys(WANT_ERROR), ...Object.keys(WANT_MISSING)].sort())
    expect(readdirSync(FIXTURES).filter((f) => f.startsWith('good-')).length).toBeGreaterThan(0)
  })

  for (const name of readdirSync(FIXTURES).filter((f) => f.startsWith('good-'))) {
    it(`${name} gives all four values`, () => {
      const config = load(fixture(name))
      expect(config).toEqual(SAMPLE)
      expect(missingKeys(config)).toEqual([])
    })
  }

  for (const [name, message] of Object.entries(WANT_ERROR)) {
    it(`${name} is refused with the key named`, () => {
      expect(() => load(fixture(name))).toThrow(ConfigError)
      expect(() => load(fixture(name))).toThrow(message)
    })
  }

  for (const [name, keys] of Object.entries(WANT_MISSING)) {
    it(`${name} leaves ${keys.join(', ')} missing`, () => {
      expect(missingKeys(load(fixture(name)))).toEqual(keys)
    })
  }
})

const FINDINGS = join(PLUGIN, 'fixtures', 'finding')
// The rules each bad finding fixture must fail for, and only those.
const WANT_FINDING = { 'bad-headings.md': ['headings', 'links'], 'bad-numbers.md': ['numbers'], 'bad-cause.md': ['cause'], 'bad-limit.md': ['limit'], 'bad-links.md': ['links'] }

describe('finding issue template, golden fixtures', () => {
  it('every bad fixture is listed here, and a good one exists', () => {
    expect(readdirSync(FINDINGS).filter((f) => f.startsWith('bad-')).sort()).toEqual(Object.keys(WANT_FINDING).sort())
    expect(readdirSync(FINDINGS).filter((f) => f.startsWith('good-')).length).toBeGreaterThan(0)
  })
  it('the one template has a fixture folder with a good and a bad fixture', () => {
    expect(readdirSync(join(SKILLS, 'metrics-read-act', 'templates'))).toEqual(['finding-issue.md'])
    expect(readdirSync(FINDINGS).some((f) => f.startsWith('good-'))).toBe(true)
    expect(readdirSync(FINDINGS).some((f) => f.startsWith('bad-'))).toBe(true)
  })
  it('the command line exits 2 for a missing file and for no argument', () => {
    const script = join(PLUGIN, 'scripts', 'finding-check.mjs')
    expect(spawnSync('node', [script, join(FINDINGS, 'nope.md')], { encoding: 'utf8' }).status).toBe(2)
    expect(spawnSync('node', [script], { encoding: 'utf8' }).status).toBe(2)
    expect(spawnSync('node', [script, join(FINDINGS, 'good-1.md')], { encoding: 'utf8' }).status).toBe(0)
    expect(spawnSync('node', [script, join(FINDINGS, 'bad-limit.md')], { encoding: 'utf8' }).status).toBe(1)
  })
  for (const f of readdirSync(FINDINGS)) {
    it(f, () => {
      const rules = [...new Set(check(readFileSync(join(FINDINGS, f), 'utf8')).map((x) => x.rule))].sort()
      expect(rules).toEqual(f.startsWith('good-') ? [] : [...WANT_FINDING[f]].sort())
    })
  }
  it('good-3 (the sections under "## Details" of a reply template) also passes the reply lint with this repo settings', async () => {
    const { lint } = await import('../../plugins/reply-style/scripts/reply-lint.mjs')
    const { loadConfig } = await import('../../plugins/reply-style/scripts/config.mjs')
    const cfg = loadConfig({ cwd: join(PLUGIN, '..', '..'), env: {} })
    expect(lint(readFileSync(join(FINDINGS, 'good-3.md'), 'utf8'), { template: true }, cfg)).toEqual([])
  })
  it('the skill lists every cause the check accepts, and the template names them', () => {
    const skill = readFileSync(join(SKILLS, 'metrics-read-act', 'SKILL.md'), 'utf8')
    const template = readFileSync(join(SKILLS, 'metrics-read-act', 'templates', 'finding-issue.md'), 'utf8')
    for (const cause of CAUSES) {
      expect(skill, cause).toContain(`| ${cause} |`)
      expect(template, cause).toContain(cause)
    }
  })
  it('the skill names the real tools of the service', () => {
    const skill = readFileSync(join(SKILLS, 'metrics-read-act', 'SKILL.md'), 'utf8')
    for (const tool of ['admin_metrics_summary', 'admin_metrics_events', 'admin_metrics_series', 'get_job_logs', 'actions_run_trigger', 'issue_write']) expect(skill).toContain(tool)
    expect(skill).toMatch(/Never change a limit/)
  })
  it('the skill asks the owner in chat when a session the owner talks to meets an owner-only item', () => {
    const skill = readFileSync(join(SKILLS, 'metrics-read-act', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ')
    expect(skill).toContain('## Blocked on you')
    expect(skill).toContain('a session the owner talks to also asks the question in chat with the question tool')
  })
})

describe('config', () => {
  it('no file means every value is empty', () => {
    expect(missingKeys(load(undefined))).toEqual(['app', 'repo', 'siteUrl', 'ingestUrl'])
  })

  it('a file that is not JSON names the file', () => {
    expect(() => load('{ not json')).toThrow(/agent-kit\.json is not valid JSON/)
  })

  it('CLAUDE_PROJECT_DIR wins over the working folder', () => {
    const projectDir = project(JSON.stringify({ metrics: { app: 'From env' } }))
    const cwd = project(JSON.stringify({ metrics: { app: 'From cwd' } }))
    expect(loadMetricsConfig({ cwd, env: { CLAUDE_PROJECT_DIR: projectDir } }).app).toBe('From env')
  })
})

describe('config edge cases', () => {
  it('a top-level repo of the wrong type or shape is refused and the error names that key', () => {
    expect(() => load(JSON.stringify({ repo: 7 }))).toThrow(/"repo" in .* must be a string/)
    expect(() => load(JSON.stringify({ repo: 'sample-app' }))).toThrow(/"repo" in .* owner\/name/)
  })
  it('the command line refuses an unknown option, a missing file and an extra argument', () => {
    const script = join(PLUGIN, 'scripts', 'metrics-config.mjs')
    const file = join(FIXTURES, 'good-1.json')
    const run = (...args) => spawnSync('node', [script, ...args], { encoding: 'utf8' })
    expect(run('--nope').status).toBe(2)
    expect(run('--config').status).toBe(2)
    expect(run('--config', file, 'extra').status).toBe(2)
    expect(run('--config', file).status).toBe(0)
  })
})

describe('skills', () => {
  const names = readdirSync(SKILLS)

  it('has the skills of this version', () => {
    expect(names.sort()).toEqual(['metrics-emit', 'metrics-read-act'])
  })

  for (const name of names) {
    it(`${name}: front matter names the folder, the config script is named, lines stay under 160 characters`, () => {
      const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8')
      const front = text.match(/^---\nname: (.+)\ndescription: (.+)\n---\n/)
      expect(front, 'front matter').not.toBeNull()
      expect(front[1]).toBe(name)
      expect(front[2].length).toBeGreaterThan(40)
      expect(text).toContain('${CLAUDE_PLUGIN_ROOT}/scripts/metrics-config.mjs')
      for (const line of text.split('\n')) expect(line.length, line).toBeLessThanOrEqual(160)
    })
  }
})

describe('install test: the plugin folder alone, in a temp project', () => {
  it('runs the config script from a copy, with no file above the plugin root', () => {
    const copy = mkdtempSync(join(tmpdir(), 'metrics-plugin-copy-'))
    roots.push(copy)
    cpSync(PLUGIN, join(copy, 'metrics'), { recursive: true })
    const script = join(copy, 'metrics', 'scripts', 'metrics-config.mjs')
    const env = { ...process.env, CLAUDE_PROJECT_DIR: project(fixture('good-1.json')) }
    const run = spawnSync('node', [script], { encoding: 'utf8', env, cwd: copy })
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('repo: acme/sample-app')
    expect(run.stdout).toContain('ingestUrl: https://sample-app.example.com/api/ops/events')
  })

  it('exits 1 and says which values to set when one is missing, and exits 2 for a broken file', () => {
    const script = join(PLUGIN, 'scripts', 'metrics-config.mjs')
    const missing = spawnSync('node', [script], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: project(fixture('bad-missing-ingest.json')) } })
    expect(missing.status).toBe(1)
    expect(missing.stdout).toContain('ingestUrl: (not set)')
    expect(missing.stdout).toContain('Set metrics.ingestUrl')
    const broken = spawnSync('node', [script], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: project(fixture('bad-http.json')) } })
    expect(broken.status).toBe(2)
    expect(broken.stderr).toContain('metrics.siteUrl')
  })
})

describe('this repository', () => {
  it('reads the plugin skills by symlink and has its own metrics settings', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
    expect(readFileSync(join(root, '.claude', 'skills', 'metrics-emit', 'SKILL.md'), 'utf8')).toBe(readFileSync(join(SKILLS, 'metrics-emit', 'SKILL.md'), 'utf8'))
    const config = loadMetricsConfig({ cwd: root, env: {} })
    expect(missingKeys(config)).toEqual([])
  })
})
