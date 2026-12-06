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
