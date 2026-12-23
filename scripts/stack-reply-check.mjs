#!/usr/bin/env node
// This repository's reply check: an adapter to the stack's templated-responses skill (Shaked/ai). It holds no reply rule.
// The rules are the skill's reply_lint.py (the lint) and reply_hook.py (the owner-comment check), run with `python3 -I`
// from a pinned checkout: TEMPLATED_RESPONSES_DIR, else the marketplace copy under ~/.claude/plugins.
//
// Usage (from the repository root):
//   npm run reply-lint -- --surface github < reply.md   the skill's lint; stdin and its exit code pass through
//   COMMENT_BODY=... COMMENT_CREATED_AT=... node scripts/stack-reply-check.mjs comment
//   node scripts/stack-reply-check.mjs fixtures <dir>   the verdicts of tests/unit/fixtures/stack-replies
// Exit codes: 0 pass or skipped, 1 a finding, 2 the stack is missing, the check did not run, or a usage error.

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isAgentComment, parseRequirements } from './requirements-drift.mjs'

export { isAgentComment }

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const REQUIREMENTS = new URL('../docs/operations/requirements.md', import.meta.url)
const MISSING = 'templated-responses not found: install it or set TEMPLATED_RESPONSES_DIR'
// A message the owner would never get: an opener, no numbered step, a bare number. The hook must deny it.
const SAMPLE = 'What you need to do\n- #1 done\n'
const GROUPS = ['comment-pass-', 'comment-fail-', 'good-', 'bad-']

/** The stack's skill folder: TEMPLATED_RESPONSES_DIR, else the marketplace copy. */
export function stackDir(env = process.env) {
  return env.TEMPLATED_RESPONSES_DIR || join(homedir(), '.claude/plugins/marketplaces/shaked-plugins/plugins/templated-responses/skills/templated-responses')
}

/** Throws MISSING unless the skill's two scripts are there. */
function requireStack(dir) {
  if (!existsSync(join(dir, 'scripts', 'reply_lint.py')) || !existsSync(join(dir, 'scripts', 'reply_hook.py'))) throw new Error(MISSING)
}

/** The skill's lint on `text`: { status, problems }, one problem per line. Throws when the stack is missing or the lint does not run. */
export function runLint(text, args = [], dir = stackDir()) {
  requireStack(dir)
  const run = spawnSync('python3', ['-I', join(dir, 'scripts', 'reply_lint.py'), ...args], { input: text, encoding: 'utf8' })
  if (run.error) throw run.error
  // A usage error or a crash exits 1 with no problem line on stdout: that is not a finding.
  if (run.status === 1 && !run.stdout.trim()) throw new Error(`reply_lint did not run: ${run.stderr.trim()}`)
  if (run.status !== 0 && run.status !== 1) throw new Error(`reply_lint exited ${run.status}: ${run.stderr.trim()}`)
  return { status: run.status, problems: run.stdout.split('\n').filter(Boolean) }
}

/**
 * The skill's owner-comment check on one GitHub comment body: the PreToolUse event the hook reads for a comment post.
 * Returns the problem texts, or [] when the hook allows the comment (it allows any comment not meant for the owner).
 */
export function checkComment(body, { dir = stackDir(), root = ROOT } = {}) {
  requireStack(dir)
  const event = { hook_event_name: 'PreToolUse', tool_name: 'mcp__github__add_issue_comment', tool_input: { body }, cwd: root }
  const run = spawnSync('python3', ['-I', join(dir, 'scripts', 'reply_hook.py')], {
    input: JSON.stringify(event),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: root }
  })
  if (run.error) throw run.error
  if (run.status !== 0) throw new Error(`reply_hook exited ${run.status}: ${run.stderr.trim()}`)
  const out = run.stdout.trim()
  if (!out) return []
  const reason = JSON.parse(out).hookSpecificOutput?.permissionDecisionReason ?? ''
  return reason.split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2))
}

/** Throws "the stack reply check did not run" unless the hook denies the sample. The hook fails open, so a silent hook must fail the check. */
export function selfCheck(opts = {}) {
  if (checkComment(SAMPLE, opts).length === 0) throw new Error('the stack reply check did not run')
  return true
}

/** The day R5's measure starts counting agent comments to the owner (docs/operations/requirements.md, UTC). */
export function r5Cutover(markdown = readFileSync(REQUIREMENTS, 'utf8')) {
  const row = parseRequirements(markdown).find((r) => r.measure === 'ownerFormFailing')
  if (!row) throw new Error('docs/operations/requirements.md has no row that counts owner comments')
  return row.cutover
}

function lintCommand(args) {
  const dir = stackDir()
  requireStack(dir)
  const run = spawnSync('python3', ['-I', join(dir, 'scripts', 'reply_lint.py'), ...args], { stdio: 'inherit' })
  if (run.error) throw run.error
  return run.status ?? 2
}

function commentCommand(env) {
  const body = env.COMMENT_BODY ?? ''
  const created = Date.parse(env.COMMENT_CREATED_AT ?? '')
  if (!Number.isFinite(created)) throw new Error('COMMENT_CREATED_AT is missing or not a time')
  if (!isAgentComment(body)) {
    console.log('stack reply check: not an agent comment, skipped')
    return 0
  }
  const cutover = r5Cutover()
  if (created < Date.parse(cutover)) {
    console.log(`stack reply check: created before the cutover ${cutover}, skipped`)
    return 0
  }
  selfCheck()
  const problems = checkComment(body)
  for (const p of problems) console.log(`- ${p}`)
  console.log(problems.length ? `stack reply check: ${problems.length} problem(s)` : 'stack reply check: OK')
  return problems.length ? 1 : 0
}

function fixturesCommand(dir) {
  selfCheck()
  const names = readdirSync(dir).filter((f) => f.endsWith('.md')).sort()
  let failures = 0
  for (const prefix of GROUPS) {
    if (!names.some((n) => n.startsWith(prefix))) {
      console.log(`FAIL no ${prefix}*.md fixture`)
      failures += 1
    }
  }
  for (const name of names) {
    const prefix = GROUPS.find((p) => name.startsWith(p))
    if (!prefix) {
      console.log(`FAIL ${name}: no good-, bad-, comment-pass- or comment-fail- prefix`)
      failures += 1
      continue
    }
    const text = readFileSync(join(dir, name), 'utf8')
    let ok
    if (prefix === 'good-') ok = runLint(text, ['--surface', 'github']).status === 0
    else if (prefix === 'bad-') ok = runLint(text, ['--surface', 'github']).status === 1
    else if (prefix === 'comment-pass-') ok = checkComment(text).length === 0
    else ok = checkComment(text).length > 0
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
    if (!ok) failures += 1
  }
  return failures ? 1 : 0
}

/** Runs one command and returns its exit code. A missing stack, a broken check or a usage error exits 2. */
export function main(argv = process.argv.slice(2), env = process.env) {
  const [command, ...rest] = argv
  try {
    if (command === 'lint') return lintCommand(rest)
    if (command === 'comment') return commentCommand(env)
    if (command === 'fixtures' && rest.length === 1) return fixturesCommand(rest[0])
    console.error('usage: stack-reply-check.mjs lint [args] | comment | fixtures <dir>')
    return 2
  } catch (error) {
    console.error(error.message)
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
