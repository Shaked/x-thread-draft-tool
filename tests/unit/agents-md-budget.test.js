// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// AGENTS.md has a word budget, counted the stack's way (`stack-config.py agents-md`): a whitespace-separated token
// counts when it holds a printable ASCII byte (0x21 to 0x7e). The budget only shrinks: max_words may not grow past
// origin/main. The check is skipped while main has no budget file. In CI the unit-shard job fetches main
// (.github/workflows/tests.yml); if the ref is missing there, the test fails instead of skipping.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUDGET = 'tests/unit/agents-md-budget.json'

const countWords = (text) => text.split(/[ \t\n\r\f\v]+/).filter((token) => /[\x21-\x7e]/.test(token)).length

// ref: false when origin/main is not fetched; max: undefined when main has no budget file.
function mainBudget() {
  const git = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  if (git(['rev-parse', '--verify', '--quiet', 'origin/main^{commit}']).status !== 0) return { ref: false }
  const shown = git(['show', `origin/main:${BUDGET}`])
  return { ref: true, max: shown.status === 0 ? JSON.parse(shown.stdout).max_words : undefined }
}

const { max_words: maxWords } = JSON.parse(readFileSync(join(ROOT, BUDGET), 'utf8'))
const base = mainBudget()
const ratchet = base.ref && base.max !== undefined ? it : it.skip

describe('AGENTS.md word budget', () => {
  it('is a whole number of at most 700 words', () => {
    expect(Number.isInteger(maxWords) && maxWords > 0 && maxWords <= 700).toBe(true)
  })

  it('has at most max_words words, counted the stack way', () => {
    const words = countWords(readFileSync(join(ROOT, 'AGENTS.md'), 'utf8'))
    expect(words, 'AGENTS.md words').toBeLessThanOrEqual(maxWords)
  })

  it('sees origin/main in CI, so the ratchet is never skipped there', () => {
    expect(base.ref || !process.env.CI, 'origin/main is not fetched in CI').toBe(true)
  })

  ratchet('does not grow max_words past origin/main', () => {
    expect(maxWords).toBeLessThanOrEqual(base.max)
  })
})
