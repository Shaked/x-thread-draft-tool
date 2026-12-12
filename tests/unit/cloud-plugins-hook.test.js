// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('../../scripts/cloud-plugins.sh', import.meta.url))
const dirs = []

// A temp HOME and a fake `claude` that logs each call to $HOME/claude.log and exits with `code`.
function setup({ code = 0, plugins } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'cloud-plugins-'))
  dirs.push(home)
  const bin = join(home, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash\necho "$*" >> "$HOME/claude.log"\nexit ${code}\n`, { mode: 0o755 })
  if (plugins) {
    const dir = join(home, '.claude/plugins/marketplaces/shaked-plugins/.claude-plugin')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'marketplace.json'), JSON.stringify({ name: 'shaked-plugins', plugins: plugins.map((name) => ({ name })) }))
  }
  const run = (env = {}) => spawnSync('bash', [SCRIPT], {
    cwd: home, env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, ...env }, encoding: 'utf8'
  })
  const calls = () => (existsSync(join(home, 'claude.log')) ? readFileSync(join(home, 'claude.log'), 'utf8').trim().split('\n') : [])
  return { run, calls, home }
}

afterEach(() => { while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true }) })

describe('cloud-plugins SessionStart hook', () => {
  it('does nothing and exits 0 outside a cloud session', () => {
    const { run, calls } = setup({ plugins: ['a', 'b'] })
    expect(run().status).toBe(0)
    expect(calls()).toEqual([])
  })

  it('does nothing in a cloud session when XT_CLOUD_PLUGINS=off', () => {
    const { run, calls } = setup({ plugins: ['a', 'b'] })
    expect(run({ CLAUDE_CODE_REMOTE: 'true', XT_CLOUD_PLUGINS: 'off' }).status).toBe(0)
    expect(calls()).toEqual([])
  })

  it('installs each marketplace plugin at user scope in a cloud session', () => {
    const { run, calls } = setup({ plugins: ['dispatcher-board', 'shaked-stack'] })
    expect(run({ CLAUDE_CODE_REMOTE: 'true' }).status).toBe(0)
    const installs = calls().filter((c) => c.startsWith('plugin install'))
    expect(installs).toEqual([
      'plugin install dispatcher-board@shaked-plugins --scope user',
      'plugin install shaked-stack@shaked-plugins --scope user'
    ])
  })

  it('skips hostile plugin names and runs nothing for them', () => {
    const { run, calls, home } = setup({ plugins: ['*', 'a;touch X', '$(touch Y)', 'good-one'] })
    const res = run({ CLAUDE_CODE_REMOTE: 'true' })
    expect(res.status).toBe(0)
    expect(calls().filter((c) => c.startsWith('plugin install'))).toEqual(['plugin install good-one@shaked-plugins --scope user'])
    expect(existsSync(join(home, 'X'))).toBe(false)
    expect(existsSync(join(home, 'Y'))).toBe(false)
    expect(res.stderr).toContain('skipped a plugin name')
  })

  it('exits 0 when every claude call fails', () => {
    const noMarket = setup({ code: 1 })
    const res = noMarket.run({ CLAUDE_CODE_REMOTE: 'true' })
    expect(res.status).toBe(0)
    expect(noMarket.calls()).toContain('plugin marketplace add Shaked/ai')
    expect(res.stderr).toContain('could not add Shaked/ai')

    const failInstall = setup({ code: 1, plugins: ['a'] })
    const res2 = failInstall.run({ CLAUDE_CODE_REMOTE: 'true' })
    expect(res2.status).toBe(0)
    expect(res2.stderr).toContain('a@shaked-plugins not installed')
  })

  it('is registered as a SessionStart hook in .claude/settings.json', () => {
    const settings = JSON.parse(readFileSync(new URL('../../.claude/settings.json', import.meta.url), 'utf8'))
    const entry = settings.hooks.SessionStart[0]
    expect(entry.matcher).toBe('startup|resume')
    expect(entry.hooks[0]).toMatchObject({ type: 'command', timeout: 180 })
    expect(entry.hooks[0].command).toContain('scripts/cloud-plugins.sh')
    expect(settings.hooks.Stop).toHaveLength(2)
    expect(settings.hooks.PreToolUse).toHaveLength(2)
  })
})
