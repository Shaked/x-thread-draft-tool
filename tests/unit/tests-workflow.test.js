// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// Guard for speed tasks S2 (#312) and #576: the static checks, six unit shards and four E2E shards are each a check of
// their own, and a merge needs all of them green. No job may be skipped or hide a failure.
const WORKFLOW = readFileSync(new URL('../../.github/workflows/tests.yml', import.meta.url), 'utf8')

// The text of one top-level job: from its `  <id>:` line to the next job key.
function jobBlock(id) {
  const lines = WORKFLOW.split('\n')
  const start = lines.indexOf(`  ${id}:`)
  expect(start, `job ${id} exists`).toBeGreaterThan(-1)
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:$/.test(l))
  return lines.slice(start, end === -1 ? undefined : end).join('\n')
}

describe('tests workflow: every shard is a check of its own', () => {
  it('never skips a gate and never lets one fail quietly', () => {
    for (const id of ['checks', 'unit-shard', 'e2e-shard']) {
      expect(jobBlock(id)).not.toMatch(/^ {4}(if|needs|continue-on-error):/m)
      expect(jobBlock(id)).not.toMatch(/continue-on-error/)
    }
    expect(jobBlock('unit-shard')).toMatch(/^ {6}fail-fast: false$/m)
    expect(jobBlock('e2e-shard')).toMatch(/^ {6}fail-fast: false$/m)
  })

  it('runs the test budget in six shards, each one passing its shard flag', () => {
    const block = jobBlock('unit-shard')
    expect(block).toMatch(/^ {6}matrix:\n\s{8}shard: \[1, 2, 3, 4, 5, 6\]$/m)
    expect(block).toMatch(/npm run test:budget -- --shard=\$\{\{ matrix\.shard \}\}\/6/)
  })

  it('keeps the static checks in their own job', () => {
    const block = jobBlock('checks')
    for (const command of ['npm run lint', 'npm run knip', 'npm run slop', 'npm run dup']) {
      expect(block).toContain(command)
    }
    expect(block).toContain('Lint database migrations')
  })

  it('runs the smoke test in the checks job, also when a check before it fails (#576)', () => {
    const block = jobBlock('checks')
    expect(block).toMatch(/- name: Start the local headless API\n {8}if: \$\{\{ !cancelled\(\) \}\}\n/)
    expect(block).toMatch(/- name: Smoke test against the local API\n {8}if: \$\{\{ !cancelled\(\) \}\}\n/)
    expect(block).toMatch(/XT_TOKEN="\$token" npm run smoke$/m)
  })

  it('runs E2E in four shards, each one passing its shard flag', () => {
    const shard = jobBlock('e2e-shard')
    expect(shard).toMatch(/^ {6}matrix:\n\s{8}shard: \[1, 2, 3, 4\]$/m)
    expect(shard).toMatch(/npm run test:e2e -- --shard=\$\{\{ matrix\.shard \}\}\/4/)
  })

  it('gives each E2E shard one weight, and no shard is empty (#576)', () => {
    const weights = /PWTEST_SHARD_WEIGHTS: '([\d:]+)'/.exec(jobBlock('e2e-shard'))[1].split(':').map(Number)
    expect(weights).toHaveLength(4)
    expect(Math.min(...weights)).toBeGreaterThan(0)
  })
})
