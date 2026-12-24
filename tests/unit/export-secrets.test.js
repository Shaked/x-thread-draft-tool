// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

// The one-time copy of stored secrets to 1Password: the job may show names, never a value, and runs on main by hand only.
const WORKFLOW = readFileSync(new URL('../../.github/workflows/export-secrets.yml', import.meta.url), 'utf8')
const SCRIPT = fileURLToPath(new URL('../../.github/export-secrets.sh', import.meta.url))
const RECIPIENT = `age1${'q'.repeat(58)}`

// A stand-in for age: it saves what it was given, so the test sees exactly what would have been locked.
function run(env) {
  const dir = mkdtempSync(join(tmpdir(), 'export-secrets-'))
  const age = join(dir, 'age')
  writeFileSync(age, '#!/usr/bin/env bash\nprintf "%s\\n" "$@" > "$(dirname "$0")/args"\ncat > "$(dirname "$0")/stdin"\n')
  chmodSync(age, 0o755)
  const out = join(dir, 'out.age')
  const result = spawnSync('bash', [SCRIPT, out], { env: { PATH: `${dir}:${process.env.PATH}`, ...env }, encoding: 'utf8' })
  const read = (name) => {
    try {
      return readFileSync(join(dir, name), 'utf8')
    } catch {
      return ''
    }
  }
  return { ...result, args: read('args'), locked: read('stdin'), out }
}

describe('export secrets script', () => {
  it('locks the set values for the given key and prints names only', () => {
    const r = run({ RECIPIENT, NAMES: 'ONE TWO THREE', ONE: 'stand-in one', TWO: 'p@ss"w\\ord$x' })
    expect(r.status).toBe(0)
    expect(JSON.parse(r.locked)).toEqual({ ONE: 'stand-in one', TWO: 'p@ss"w\\ord$x' })
    expect(r.args.split('\n')).toEqual(expect.arrayContaining(['--encrypt', '--recipient', RECIPIENT, '--output', r.out]))
    expect(r.stdout).toContain('- ONE: in the file')
    expect(r.stdout).toContain('- THREE: not set here, left out')
    expect(r.stdout + r.stderr).not.toMatch(/stand-in|p@ss/)
  })

  it.each([
    ['a key that is not an age public key', { RECIPIENT: 'ssh-ed25519 AAAA', NAMES: 'ONE', ONE: 'stand-in' }],
    ['a name that is not a plain variable name', { RECIPIENT, NAMES: 'ONE;id', ONE: 'stand-in' }],
    ['no value set at all', { RECIPIENT, NAMES: 'ONE TWO' }],
  ])('stops before age runs for %s', (_title, env) => {
    const r = run(env)
    expect(r.status).toBe(1)
    expect(r.args).toBe('')
    expect(r.stdout + r.stderr).not.toMatch(/stand-in/)
  })
})

describe('export secrets workflow', () => {
  it('starts by hand only, and each job runs on main only', () => {
    expect(WORKFLOW).toMatch(/^on:\n\s+workflow_dispatch:\n\s+inputs:\n\s+recipient:/m)
    expect(WORKFLOW).not.toMatch(/^\s+(push|pull_request|pull_request_target|schedule|issues|workflow_run):/m)
    expect(WORKFLOW.match(/if: github\.ref == 'refs\/heads\/main' && github\.actor == github\.repository_owner$/gm)).toHaveLength(
      WORKFLOW.match(/runs-on:/g).length,
    )
  })

  it('can only read the repository, keeps no credentials, and keeps the file one day', () => {
    expect(WORKFLOW).toMatch(/^permissions:\n\s+contents: read\n\n/m)
    expect(WORKFLOW).not.toMatch(/: write\b/)
    expect(WORKFLOW.match(/persist-credentials: false/g)).toHaveLength(WORKFLOW.match(/actions\/checkout@/g).length)
    expect(WORKFLOW).toMatch(/environment: \{ name: '\$\{\{ matrix\.target \}\}', deployment: false \}/)
    expect(WORKFLOW.match(/retention-days: 1$/gm)).toHaveLength(WORKFLOW.match(/actions\/upload-artifact@/g).length)
  })

  it('gives a secret to the script through env only, and names every one it passes', () => {
    const commands = WORKFLOW.split('\n').filter((l) => /^\s+run:/.test(l)).join('\n')
    expect(commands).not.toMatch(/\$\{\{/)
    for (const block of WORKFLOW.split('- name: ').filter((b) => b.includes('${{ secrets.'))) {
      const names = block.match(/NAMES: (.+)/)[1].split(' ')
      const passed = [...block.matchAll(/^\s+([A-Z_]+): \$\{\{ secrets\.([A-Z_]+) \}\}$/gm)]
      expect(passed.map((m) => m[1])).toEqual(names)
      expect(passed.every((m) => m[1] === m[2])).toBe(true)
    }
  })
})
