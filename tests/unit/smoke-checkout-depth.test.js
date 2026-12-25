// @vitest-environment node
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { RANGE_MAX } from '../../scripts/deploy-message.mjs'

// The live notice walks RANGE_MAX first-parent commits from the deployed commit and reads the parent of the last one.
// deploy-notice.yml sends it from a checkout of main, whose head can be ahead of the deployed commit, so it fetches the
// whole history. The smoke run itself reads no history and holds no secret.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (file) => readFileSync(resolve(ROOT, file), 'utf8')

describe('production notice: checkout depth', () => {
  it('fetches the whole history for the live notice range', () => {
    expect(RANGE_MAX).toBeGreaterThan(0)
    expect(read('.github/workflows/deploy-notice.yml')).toMatch(/^ {10}fetch-depth: 0$/m)
    expect(read('.github/workflows/smoke-deployed.yml')).not.toMatch(/fetch-depth/)
  })
})

describe('deployed smoke run: no secret for a notice, only a request to main', () => {
  const smoke = read('.github/workflows/smoke-deployed.yml')
  const notice = read('.github/workflows/deploy-notice.yml')

  it('downloads no pictures, checks out no sender and reads no Telegram or vault secret', () => {
    expect(smoke).not.toMatch(/changelog-pictures|owner-updates|notify\.py|TELEGRAM_|OP_SERVICE_ACCOUNT_TOKEN/)
  })

  it('asks main with its own run id only, for a production deployment, and never fails the job', () => {
    const step = smoke.slice(smoke.indexOf('      - name: "Telegram: ask main to send the production notice"'))
    expect(step).toMatch(/^ {8}if: "!cancelled\(\) && github\.event_name == 'deployment_status' && github\.event\.deployment\.environment == 'Production'"$/m)
    expect(step).toMatch(/^ {8}continue-on-error: true$/m)
    expect(step).toMatch(/workflows\/deploy-notice\.yml\/dispatches" \\\n\s+-f "ref=\$MAIN" -f "inputs\[run_id\]=\$GITHUB_RUN_ID"/)
    expect(step.match(/\$\{\{[^}]*\}\}/g).every((e) => /^\$\{\{ github\.(token|event\.repository\.default_branch) \}\}$/.test(e))).toBe(true)
    // The token is in this step's env only, and the one write scope of the job is starting that workflow.
    expect(smoke.match(/github\.token/g)).toHaveLength(1)
    expect(smoke.match(/: write\b/g)).toEqual([': write', ': write'])
    expect(smoke).toMatch(/^ {6}id-token: write$/m)
    expect(smoke).toMatch(/^ {6}actions: write$/m)
  })

  it('main runs on main only, trusts a plain number only, and checks the run before it reads the vault', () => {
    expect(notice).toMatch(/^on:\n {2}workflow_dispatch:\n/m)
    expect(notice).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'$/m)
    expect(notice).toMatch(/^ {4}environment:\n {6}name: vault-public\n {6}deployment: false$/m)
    expect(notice).toMatch(/case "\$RUN_ID" in ''\|\*\[!0-9\]\*\)/)
    expect(notice).toMatch(/git merge-base --is-ancestor "\$sha" HEAD/)
    expect(notice).toMatch(/select\(\.creator\.login == "vercel\[bot\]"\)/)
    // Only the Production smoke run asks; a late re-run still counts; a re-run of a run that passed is not announced twice.
    expect(notice).toMatch(/select\(\.name == "Telegram: ask main to send the production notice"\)\]\[0\]\.conclusion/)
    expect(notice).toMatch(/\[ "\$asked" = success \] \|\| none /)
    expect(notice).toMatch(/now - \(\.run_started_at \| fromdateiso8601\)\) < 3600/)
    expect(notice).toMatch(/runs\/\$RUN_ID\/attempts\/\$n\/jobs/)
    const checkAt = notice.indexOf('- name: Check the smoke run')
    expect(checkAt).toBeGreaterThan(-1)
    expect(notice.indexOf('secrets.OP_SERVICE_ACCOUNT_TOKEN')).toBeGreaterThan(checkAt)
    expect([...new Set([...notice.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]))]).toEqual(['OP_SERVICE_ACCOUNT_TOKEN'])
    // No input reaches shell text: every run block is free of ${{ }}.
    for (const block of notice.split(/\n {8}run: /).slice(1)) expect(block.split(/\n {6}- name:/)[0]).not.toMatch(/\$\{\{/)
  })
})
