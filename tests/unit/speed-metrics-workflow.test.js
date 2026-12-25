// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// Task S5 (#310): the speed workflow only reads. Its permissions are exact, it keeps no credentials,
// and it never puts a commit or pull request title into shell text.
const WORKFLOW = readFileSync(new URL('../../.github/workflows/speed-metrics.yml', import.meta.url), 'utf8')

describe('speed metrics workflow', () => {
  it('runs after the production smoke test and on demand, nothing else', () => {
    expect(WORKFLOW).toMatch(/^on:\n\s+workflow_dispatch:/m)
    expect(WORKFLOW).toMatch(/workflow_run:\n\s+workflows: \['Smoke test \(deployed\)'\]\n\s+types: \[completed\]/)
    expect(WORKFLOW).not.toMatch(/^\s*schedule:/m)
    expect(WORKFLOW).not.toMatch(/^\s*-\s*cron:/m)
  })

  it('has the read permissions of the plan, and one write: the gate issue (task M7)', () => {
    expect(WORKFLOW).toMatch(/^permissions:\n\s+contents: read\n\s+actions: read\n\s+pull-requests: read\n\s+deployments: read\n/m)
    // Two write scopes: issues, the per-merge gate (plan #439, section 6), and actions in the relay job only, which
    // starts this workflow on main and holds no secret.
    expect(WORKFLOW.match(/: write\b/g)).toHaveLength(2)
    expect(WORKFLOW).toMatch(/^\s+issues: write$/m)
    const relay = WORKFLOW.slice(WORKFLOW.indexOf('\n  relay:\n'), WORKFLOW.indexOf('\n  measure:\n'))
    expect(relay).toMatch(/^ {4}permissions:\n {6}contents: read\n {6}actions: write {2}#[^\n]*$/m)
    expect(relay).not.toMatch(/secrets\.|environment:/)
    expect(WORKFLOW).not.toMatch(/id-token/)
  })

  it('does not keep the checkout credentials', () => {
    expect(WORKFLOW).toMatch(/persist-credentials: false/)
  })

  it('reads commit and pull request titles nowhere in shell text', () => {
    expect(WORKFLOW).not.toMatch(/head_commit\.message|head_commit\.author|pull_request\.title|\.title\b/)
  })

  it('measures on main only, with the vault environment, and reads one secret: the 1Password token', () => {
    const measure = WORKFLOW.slice(WORKFLOW.indexOf('\n  measure:\n'))
    expect(measure).toMatch(/^ {4}if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'$/m)
    expect(measure).toMatch(/^ {4}environment:\n {6}name: vault-public\n {6}deployment: false$/m)
    expect([...new Set([...WORKFLOW.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]))]).toEqual(['OP_SERVICE_ACCOUNT_TOKEN'])
    // The merge commit reaches the script through the environment; the script accepts a full sha only.
    expect(measure).toMatch(/MERGE_SHA: \$\{\{ inputs\.merge \}\}/)
    expect(measure).toMatch(/--merge "\$MERGE_SHA"/)
  })

  it('skips a cancelled smoke run, and installs no packages', () => {
    expect(WORKFLOW).toMatch(/github\.event\.workflow_run\.conclusion != 'cancelled'/)
    // Comments may say "no npm ci"; only the commands count.
    const commands = WORKFLOW.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
    expect(commands).not.toMatch(/npm ci|npm install/)
  })
})
