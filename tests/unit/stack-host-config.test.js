// @vitest-environment node
// What the shared stack reads from this repository: .claude/metrics.json and .claude/task-janitor.json, and the one
// wrapper that stays here (scripts/agent-pr.sh, smoke only). Every GitHub call goes through a fake gh on PATH, so no test reaches the network.
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const WRAPPER = join(ROOT, 'scripts/agent-pr.sh')
const readText = (path) => readFileSync(join(ROOT, path), 'utf8')
const readJson = (path) => JSON.parse(readText(path))

// A fake gh that appends its arguments to a log and prints nothing. The log is the only record of a call.
function fakeGh() {
  const dir = mkdtempSync(join(tmpdir(), 'stack-host-gh-'))
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const log = join(dir, 'gh.log')
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "$@" >> "$FAKE_GH_LOG"\n')
  chmodSync(join(bin, 'gh'), 0o755)
  return { dir, log, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH_LOG: log } }
}

describe('.claude/settings.json and .claude/stack.json after the stack reply check (#972 part c2)', () => {
  it('runs no hook from a plugins/ folder of this repository, keeps the policy and SessionStart hooks', () => {
    const settings = readJson('.claude/settings.json')
    expect(JSON.stringify(settings)).not.toContain('plugins/')
    expect(JSON.stringify(settings.hooks.PreToolUse)).toContain('scripts/permission-policy-hook.mjs')
    expect(JSON.stringify(settings.hooks.SessionStart)).toContain('scripts/cloud-plugins.sh')
    expect(settings.hooks).not.toHaveProperty('Stop')
    expect(settings.enabledPlugins['templated-responses@shaked-plugins']).toBe(true)
  })

  it('stack.json has no reply.hook switch, and pins templated-responses to the tag version', () => {
    const stack = readJson('.claude/stack.json')
    expect(stack).not.toHaveProperty('reply')
    expect(stack.stackVersion['templated-responses']).toBe('0.1.4')
  })
})

describe('.claude/metrics.json is the metrics settings of this repository', () => {
  it('has exactly the four keys, https URLs, and the repo of .claude/stack.json', () => {
    const metrics = readJson('.claude/metrics.json')
    expect(Object.keys(metrics).sort()).toEqual(['app', 'ingestUrl', 'repo', 'siteUrl'])
    expect(metrics.siteUrl).toMatch(/^https:\/\//)
    expect(metrics.ingestUrl).toMatch(/^https:\/\//)
    expect(metrics.repo).toBe(readJson('.claude/stack.json').repo)
  })

  it('is written with 2-space indent and a final newline', () => {
    const text = readText('.claude/metrics.json')
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
  })
})

describe('scripts/agent-pr.sh keeps only smoke', () => {
  it('merge exits 2 with the pointer message and makes no call to gh', () => {
    const gh = fakeGh()
    const run = spawnSync('bash', [WRAPPER, 'merge'], { cwd: ROOT, env: gh.env, encoding: 'utf8' })
    expect(run.status).toBe(2)
    expect(run.stderr).toBe('agent-pr: branch, push, pr, checks and repo are in the pr-workflow skill (agent-pr.sh in its folder)\n')
    expect(existsSync(gh.log)).toBe(false)
  })

  it('smoke reads the repository from .claude/stack.json (a fake gh on PATH records the call)', () => {
    // A temp project with its own stack.json, so the repository must come from that file and not from this repo.
    const project = mkdtempSync(join(tmpdir(), 'stack-host-project-'))
    mkdirSync(join(project, 'scripts'))
    mkdirSync(join(project, '.claude'))
    copyFileSync(WRAPPER, join(project, 'scripts', 'agent-pr.sh'))
    writeFileSync(join(project, '.claude', 'stack.json'), JSON.stringify({ repo: 'acme/sample-app' }))
    const git = (args) => spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: project, encoding: 'utf8' })
    git(['init', '-q'])
    git(['commit', '-q', '--allow-empty', '-m', 'init'])

    const gh = fakeGh()
    const run = spawnSync('bash', [join(project, 'scripts', 'agent-pr.sh'), 'smoke'], { cwd: project, env: gh.env, encoding: 'utf8' })
    // The fake gh prints nothing, so there is no deployed smoke run: exit 1 after the call was recorded.
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('no deployed smoke run')
    const calls = readFileSync(gh.log, 'utf8').trim().split('\n')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatch(/^api repos\/acme\/sample-app\/actions\/workflows\/smoke-deployed\.yml\/runs\?head_sha=[0-9a-f]{40}/)
  })
})

describe('.claude/task-janitor.json is the task janitor settings of this repository', () => {
  const KEYS = ['boardIssue', 'dispatcherIssue', 'manualTestsIssue', 'reportIssue']
  it('has exactly the four keys, and each is a whole number', () => {
    const settings = readJson('.claude/task-janitor.json')
    expect(Object.keys(settings).sort()).toEqual(KEYS)
    for (const key of KEYS) expect(Number.isInteger(settings[key]), key).toBe(true)
  })

  it('has no replyLint: the janitor reports reply style as not checked', () => {
    expect(readJson('.claude/task-janitor.json')).not.toHaveProperty('replyLint')
  })

  it('is written with 2-space indent and a final newline', () => {
    const text = readText('.claude/task-janitor.json')
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
  })
})
