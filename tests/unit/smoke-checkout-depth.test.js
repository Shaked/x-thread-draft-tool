// @vitest-environment node
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { RANGE_MAX } from '../../scripts/notify-telegram.mjs'

// #885: the deployed smoke job checks out a shallow clone. The live notice walks RANGE_MAX first-parent commits and reads
// the parent of the last one, so the clone must hold at least RANGE_MAX + 1 commits to give the same answer as full history.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

describe('deployed smoke job: checkout depth', () => {
  it('fetches enough history for the live notice range', () => {
    const workflow = readFileSync(resolve(ROOT, '.github/workflows/smoke-deployed.yml'), 'utf8')
    const depth = Number(/fetch-depth:\s*(\d+)/.exec(workflow)?.[1])
    expect(depth).toBeGreaterThanOrEqual(RANGE_MAX + 1)
  })
})

// #885 round 2: the pictures download for the live notice runs beside the smoke test, not as a step after it.
describe('deployed smoke job: pictures download', () => {
  const workflow = readFileSync(resolve(ROOT, '.github/workflows/smoke-deployed.yml'), 'utf8')

  it('starts in the background before the smoke test and is waited for after it', () => {
    const start = workflow.indexOf('node scripts/changelog-pictures.mjs >')
    const smoke = workflow.indexOf('npm run smoke')
    const wait = workflow.indexOf('wait "$pictures_pid"')
    expect(start).toBeGreaterThan(-1)
    expect(start).toBeLessThan(smoke)
    expect(wait).toBeGreaterThan(smoke)
    expect(workflow).not.toMatch(/- name: "Changelog pictures from the pull request's run"/)
  })

  it('gives the token to the download only, and only for production deployments', () => {
    expect(workflow).toMatch(/GH_TOKEN="\$PICTURES_TOKEN" node scripts\/changelog-pictures\.mjs/)
    expect(workflow).not.toMatch(/^\s+GH_TOKEN:/m)
    // The step env holds the token for the whole step, so it is unset before the OIDC request and the smoke test.
    const start = workflow.indexOf('GH_TOKEN="$PICTURES_TOKEN"')
    const unset = workflow.indexOf('unset PICTURES_TOKEN')
    expect(unset).toBeGreaterThan(start)
    expect(unset).toBeLessThan(workflow.indexOf('curl -sS'))
    expect(unset).toBeLessThan(workflow.indexOf('npm run smoke'))
    expect(workflow).toMatch(/\[ "\$GITHUB_EVENT_NAME" = "deployment_status" \] && \[ "\$DEPLOY_ENV" = "Production" \]/)
  })
})
