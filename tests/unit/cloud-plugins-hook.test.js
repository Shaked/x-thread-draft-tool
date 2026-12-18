// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('../../scripts/cloud-plugins.sh', import.meta.url))
const REPO_SETTINGS = fileURLToPath(new URL('../../.claude/settings.json', import.meta.url))
const CLOUD = { CLAUDE_CODE_REMOTE: 'true' }
const dirs = []

// A temp HOME, a project whose .claude/settings.json has `enabled` as enabledPlugins, and a fake `claude`
// that logs each call to $HOME/claude.log and exits with `code`. `market` (names) writes the marketplace
// file the hook reads; leave it out to simulate a marketplace that cannot be added.
function setup({ code = 0, market, enabled = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'cloud-plugins-'))
  dirs.push(home)
  const bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash\necho "$*" >> "$HOME/claude.log"\nexit ${code}\n`, { mode: 0o755 })
  if (market) {
    const dir = join(home, '.claude/plugins/marketplaces/shaked-plugins/.claude-plugin')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'marketplace.json'), JSON.stringify({ name: 'shaked-plugins', plugins: market.map((name) => ({ name })) }))
  }
  const project = join(home, 'project')
  mkdirSync(join(project, '.claude'), { recursive: true })
  writeFileSync(join(project, '.claude/settings.json'), JSON.stringify({ enabledPlugins: enabled }))
  const run = (env = {}) => spawnSync('bash', [SCRIPT], {
    cwd: home, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, CLAUDE_PROJECT_DIR: project, ...env }, encoding: 'utf8'
  })
  const calls = () => (existsSync(join(home, 'claude.log')) ? readFileSync(join(home, 'claude.log'), 'utf8').trim().split('\n') : [])
  return { run, calls, home }
}

const installs = (calls) => calls.filter((c) => c.startsWith('plugin install'))

afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }) })

describe('cloud-plugins SessionStart hook', () => {
  it('does nothing and exits 0 outside a cloud session', () => {
    const { run, calls } = setup({ market: ['a'], enabled: { 'a@shaked-plugins': true } })
    expect(run().status).toBe(0)
    expect(calls()).toEqual([])
  })

  it('installs only the plugins the host settings enable, at user scope', () => {
    const { run, calls } = setup({
      market: ['dispatcher-board', 'shaked-stack', 'off-one'],
      enabled: { 'dispatcher-board@shaked-plugins': true, 'shaked-stack@shaked-plugins': true, 'off-one@shaked-plugins': false }
    })
    expect(run(CLOUD).status).toBe(0)
    expect(installs(calls())).toEqual([
      'plugin install dispatcher-board@shaked-plugins --scope user',
      'plugin install shaked-stack@shaked-plugins --scope user'
    ])
  })

  it('does not install a marketplace plugin the host settings leave out, permissions included', () => {
    const { run, calls } = setup({ market: ['permissions', 'metrics'], enabled: { 'metrics@shaked-plugins': true } })
    expect(run(CLOUD).status).toBe(0)
    expect(installs(calls())).toEqual(['plugin install metrics@shaked-plugins --scope user'])
  })

  it('the repository enables only shaked-plugins entries, and permissions only with its reviewed config', () => {
    const { enabledPlugins } = JSON.parse(readFileSync(REPO_SETTINGS, 'utf8'))
    const keys = Object.keys(enabledPlugins)
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.every((k) => k.endsWith('@shaked-plugins') && enabledPlugins[k] === true)).toBe(true)
    const config = fileURLToPath(new URL('../../.claude/permissions.json', import.meta.url))
    expect(keys.includes('permissions@shaked-plugins')).toBe(existsSync(config))
    if (existsSync(config)) {
      const reviewed = JSON.parse(readFileSync(config, 'utf8'))
      expect(Object.keys(reviewed)).toEqual(['commands', 'sql'])
      expect(reviewed.commands).toEqual([])
      expect(reviewed.sql).toEqual({
        tools: {
          'mcp__ec626e6e-2b86-4e4f-8af1-030b2204b22a__run_sql': 'sql',
          'mcp__Neon__run_sql': 'sql'
        }
      })
    }
  })

  it('skips hostile plugin names and runs nothing for them', () => {
    const { run, calls, home } = setup({
      market: ['good-one'],
      enabled: { '*@shaked-plugins': true, 'a;touch X@shaked-plugins': true, '$(touch Y)@shaked-plugins': true, 'good-one@shaked-plugins': true }
    })
    const res = run(CLOUD)
    expect(res.status).toBe(0)
    expect(installs(calls())).toEqual(['plugin install good-one@shaked-plugins --scope user'])
    expect(existsSync(join(home, 'X'))).toBe(false)
    expect(existsSync(join(home, 'Y'))).toBe(false)
    expect(res.stderr).toContain('skipped a plugin name')
  })

  it('exits 0 when every claude call fails', () => {
    const noMarket = setup({ code: 1, enabled: { 'a@shaked-plugins': true } })
    const res = noMarket.run(CLOUD)
    expect(res.status).toBe(0)
    expect(noMarket.calls()).toContain('plugin marketplace add Shaked/ai')
    expect(res.stderr).toContain('could not add Shaked/ai')

    const failInstall = setup({ code: 1, market: ['a'], enabled: { 'a@shaked-plugins': true } })
    const res2 = failInstall.run(CLOUD)
    expect(res2.status).toBe(0)
    expect(res2.stderr).toContain('a@shaked-plugins not installed')
  })

  it('is registered as a SessionStart hook in .claude/settings.json', () => {
    const settings = JSON.parse(readFileSync(REPO_SETTINGS, 'utf8'))
    const entry = settings.hooks.SessionStart[0]
    expect(entry.matcher).toBe('startup|resume')
    expect(entry.hooks[0]).toMatchObject({ type: 'command', timeout: 180 })
    expect(entry.hooks[0].command).toContain('scripts/cloud-plugins.sh')
    // The reply hooks left this file (#972 part c2): the stack's plugin brings its own Stop and PreToolUse hooks.
    expect(settings.hooks).not.toHaveProperty('Stop')
    expect(settings.hooks.PreToolUse.map((e) => e.matcher)).toEqual(['Bash'])
  })
})
