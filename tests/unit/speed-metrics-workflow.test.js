// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// Task S5 (#310): the speed workflow only reads. Its permissions are exact, it keeps no credentials,
// and it never puts a commit or pull request title into shell text.
const WORKFLOW = readFileSync(new URL('../../.github/workflows/speed-metrics.yml', import.meta.url), 'utf8')

describe('speed metrics workflow', () => {
  it('runs on demand, nothing else: no run per merge', () => {
    expect(WORKFLOW).toMatch(/^on:\n\s+workflow_dispatch:/m)
    expect(WORKFLOW).not.toMatch(/^\s*workflow_run:/m)
    expect(WORKFLOW).not.toMatch(/^\s*schedule:/m)
    expect(WORKFLOW).not.toMatch(/^\s*-\s*cron:/m)
  })

  it('has the read permissions of the plan and no write, so it can open no issue', () => {
    expect(WORKFLOW).toMatch(/^permissions:\n\s+contents: read\n\s+actions: read\n\s+pull-requests: read\n\s+deployments: read\n/m)
    expect(WORKFLOW).not.toMatch(/: write\b|write-all/)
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
    expect(measure).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'$/m)
    expect(measure).toMatch(/^ {4}environment:\n {6}name: vault-public\n {6}deployment: false$/m)
    expect([...new Set([...WORKFLOW.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]))]).toEqual(['OP_SERVICE_ACCOUNT_TOKEN'])
    // The input reaches the script through the environment; the script accepts a whole number only.
    expect(measure).toMatch(/LAST: \$\{\{ inputs\.last/)
    expect(measure).toMatch(/--last "\$LAST"/)
  })

  it('installs no packages', () => {
    // Comments may say "no npm ci"; only the commands count.
    const commands = WORKFLOW.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
    expect(commands).not.toMatch(/npm ci|npm install/)
  })
})
