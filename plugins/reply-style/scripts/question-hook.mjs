#!/usr/bin/env node
// PreToolUse hook for the question tool (AskUserQuestion). Claude Code passes the call as JSON on stdin.
// Each question and its option labels and descriptions go through the reply lint (kind question) before the question is shown.
// Exit 2 with the failing rules on stderr blocks the call, so the session rewrites the question. Any other outcome exits 0.
// Fail-open: no marker file, a missing or broken .claude/agent-kit.json, bad input or any error lets the question through.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { ConfigError, loadConfig } from './config.mjs'
import { DEFAULT_CONFIG, lint } from './reply-lint.mjs'
import { optedIn } from './owner-marker.mjs'

/** True for an entry that is an object; null, a string or a number is a malformed entry and is let through. */
const isEntry = (value) => value !== null && typeof value === 'object'

/** The text the lint reads for one question: its text, then one `Option "label": description` line per option. */
export function questionText(question) {
  const lines = [String(question?.question ?? '').trim()]
  const options = Array.isArray(question?.options) ? question.options.filter(isEntry) : []
  for (const option of options) {
    lines.push(`Option "${String(option?.label ?? '').trim()}": ${String(option?.description ?? '').trim()}`)
  }
  return lines.join('\n')
}

/** Null (let the question through) or { lines }: one line per failing rule, for stderr. Pure: no file reads. */
export function decide(input, config = DEFAULT_CONFIG) {
  if (!input || input.tool_name !== 'AskUserQuestion') return null
  const questions = input.tool_input?.questions
  if (!Array.isArray(questions)) return null
  const lines = []
  questions.forEach((question, i) => {
    if (!isEntry(question)) return // a malformed entry is let through (fail open)
    for (const f of lint(questionText(question), { kind: 'question' }, config)) {
      lines.push(`question ${i + 1}, line ${f.line}: ${f.rule}: ${f.message}`)
    }
  })
  return lines.length ? { lines } : null
}

/** Runs the hook. Returns the exit code: 2 blocks the question, 0 lets it through. */
export function main(env = process.env, read = () => readFileSync(0, 'utf8')) {
  if (!optedIn(env)) return 0
  let input
  try {
    input = JSON.parse(read())
  } catch {
    return 0 // not JSON: let the question through
  }
  let config
  try {
    config = loadConfig({ env })
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    process.stderr.write(`reply-style: question check skipped, config broken: ${error.message}\n`)
    return 0
  }
  const result = decide(input, config)
  if (!result) return 0
  process.stderr.write(
    'Your question to the owner breaks the reply-style rules, so it was not shown. Rewrite it as a note, not a form: ' +
      'the first sentence is the question and ends with "?", no "Item:" or "Context:" line, no issue or PR number or link, ' +
      '"If nobody answers: ..." says the default, and every option says its cost or effect. ' +
      'Six examples (three good, three bad) are in the reply-style skill, section "Owner questions".\n' +
      `${result.lines.join('\n')}\n`
  )
  return 2
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Any error that gets this far is fail-open: exit 0, the question goes through.
  try {
    process.exitCode = main()
  } catch (error) {
    process.stderr.write(`reply-style: question check skipped, error: ${error?.message ?? error}\n`)
    process.exitCode = 0
  }
}
