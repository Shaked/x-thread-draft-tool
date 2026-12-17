// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// AGENTS.md has a word budget, counted the stack's way (`stack-config.py agents-md`): a whitespace-separated token
// counts when it holds a printable ASCII byte (0x21 to 0x7e). The budget only shrinks: max_words may not grow past
// origin/main, and that check is skipped while origin/main has no budget file.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUDGET = 'tests/unit/agents-md-budget.json'

const countWords = (text) => text.split(/[ \t\n\r\f\v]+/).filter((token) => /[\x21-\x7e]/.test(token)).length

function mainMaxWords() {
  try {
    const shown = execFileSync('git', ['show', `origin/main:${BUDGET}`], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return JSON.parse(shown).max_words
  } catch {
    return undefined
  }
}

const { max_words: maxWords } = JSON.parse(readFileSync(join(ROOT, BUDGET), 'utf8'))
const onMain = mainMaxWords() === undefined ? it.skip : it

describe('AGENTS.md word budget', () => {
  it('is a whole number of at most 700 words', () => {
    expect(Number.isInteger(maxWords) && maxWords > 0 && maxWords <= 700).toBe(true)
  })

  it('has at most max_words words, counted the stack way', () => {
    const words = countWords(readFileSync(join(ROOT, 'AGENTS.md'), 'utf8'))
    expect(words, 'AGENTS.md words').toBeLessThanOrEqual(maxWords)
  })

  onMain('does not grow max_words past origin/main', () => {
    expect(maxWords).toBeLessThanOrEqual(mainMaxWords())
  })
})
