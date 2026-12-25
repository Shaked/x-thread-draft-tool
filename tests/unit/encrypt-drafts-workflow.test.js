// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// The dry run reads the production database address from 1Password, on main only, and gives it to one step.
const WORKFLOW = readFileSync(new URL('../../.github/workflows/encrypt-drafts.yml', import.meta.url), 'utf8')

describe('encrypt drafts workflow', () => {
  it('starts by hand only, runs on main only, and can only read the repository', () => {
    expect(WORKFLOW).toMatch(/^on:\n\s+workflow_dispatch:/m)
    expect(WORKFLOW).not.toMatch(/^\s+(push|pull_request|pull_request_target|schedule|issues|workflow_run):/m)
    expect(WORKFLOW).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'$/m)
    expect(WORKFLOW).toMatch(/^permissions:\n\s+contents: read\n\n/m)
    expect(WORKFLOW).not.toMatch(/: write\b/)
  })

  it('reads one stored secret, the vault token, in the vault environment', () => {
    expect([...WORKFLOW.matchAll(/\$\{\{ secrets\.(\w+)/g)].map((m) => m[1])).toEqual(['OP_SERVICE_ACCOUNT_TOKEN'])
    expect(WORKFLOW).toMatch(/^ {4}environment:\n {6}name: vault-public\n {6}deployment: false$/m)
    expect(WORKFLOW).toMatch(/\.github\/op-secret\.sh x-thread-draft-tool-DATABASE_URL_UNPOOLED/)
  })

  it('masks the address and gives it to the dry run step only', () => {
    expect(WORKFLOW).toMatch(/echo "::add-mask::\$\{address\/\/'%'\/%25\}"\n\s+echo "address=\$address" >> "\$GITHUB_OUTPUT"/)
    expect(WORKFLOW).not.toMatch(/GITHUB_ENV/)
    expect(WORKFLOW.match(/steps\.vault\.outputs\.address/g)).toHaveLength(1)
  })

  it('only ever runs the dry run', () => {
    expect(WORKFLOW).toMatch(/args=\(--dry-run --batch "\$BATCH"\)/)
    expect(WORKFLOW).not.toMatch(/--apply|--restore-plain|--verify/)
  })
})
