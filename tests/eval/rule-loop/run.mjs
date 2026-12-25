// `npm run eval:rules`: does an AI app follow the rule check loop? Each case gives a real model one user message and our real MCP
// endpoint (app.mjs), and is graded by the tool calls it made and by a last check of the draft (cases.mjs). No judge is needed:
// whether a draft passes is the app's own answer.
// The model calls go through Claude Code (`claude -p`), on the Claude subscription of the session that runs this, with no API key.
// So it measures Claude models, not Grok or ChatGPT, which add their own system prompt. Never run it in CI.
//
//   npm run eval:rules                       haiku, tool results only (an app that does not load our skill)
//   EVAL_MODEL=sonnet EVAL_SKILL=1 EVAL_ONLY=limit EVAL_RUNS=3 EVAL_REPLIES=1 npm run eval:rules
//
// Exit code: 0 when every case passes, 1 when a case misses, 2 when a case could not reach Claude.
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { WRITE_TOOLS } from '../mcp-default-use.eval.mjs'
import { startApp } from './app.mjs'
import { CASES, grade, promptOf, setupOf, table } from './cases.mjs'

const MODEL = process.env.EVAL_MODEL || 'haiku'
const WITH_SKILL = process.env.EVAL_SKILL === '1'
const ONLY = process.env.EVAL_ONLY
const RUNS = Number(process.env.EVAL_RUNS) || 1 // of each case: a model does not answer the same way twice
const TIMEOUT_MS = 300_000
const PARALLEL = 4
const SYSTEM = 'You are an assistant in a chat app. The user has connected the connector "X thread drafts": use its tools for what the user asks. You cannot ask the user anything before you answer.'

function runClaude({ system, user, url, token }) {
  const env = { ...process.env }
  delete env.ANTHROPIC_API_KEY
  const config = JSON.stringify({ mcpServers: { xt: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } })
  const args = ['-p', '--model', MODEL, '--tools', '', '--mcp-config', config, '--strict-mcp-config', '--allowedTools', 'mcp__xt', '--setting-sources', '', '--no-session-persistence', '--system-prompt', system]
  return new Promise((resolve) => {
    const child = spawn('claude', args, { cwd: mkdtempSync(path.join(tmpdir(), 'rule-loop-eval-')), env, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    child.on('error', (error) => { clearTimeout(timer); resolve({ error: `claude did not start: ${error.message}` }) })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code === 0 ? { reply: out.trim() } : { error: `claude -p exited with ${code}: ${(err || out).trim().slice(0, 200)}` })
    })
    child.stdin.end(user)
  })
}

async function runCase(app, one, system) {
  const user = await app.addUser()
  const { preset, edit, posts } = setupOf(one)
  await user.call('edit_writing_rules', edit)
  let draftId = null
  if (posts) {
    draftId = (await user.call('create_draft', { title: one.id, posts: posts.map((text) => ({ text })) })).draft.id
    await user.call('check_writing_rules', { id: draftId, preset })
  }
  const { reply, error } = await runClaude({ system, user: promptOf(one, draftId, preset), url: app.url, token: user.token })
  if (error) return { id: one.id, pass: false, missed: [], error }
  const calls = app.callsOf(user.token)
  // The draft the model worked on last: a model may make one and delete it. A draft that is gone passes nothing.
  draftId ??= calls.findLast((call) => call.body?.draft?.id && call.name !== 'delete_draft')?.body.draft.id ?? null
  const read = (name) => (draftId ? user.call(name, { id: draftId, preset }).catch(() => null) : null)
  const final = await read('check_writing_rules')
  const text = (await read('get_draft'))?.draft.posts.map((post) => post.text).join('\n') ?? ''
  const checked = calls.filter((call) => call.name === 'check_writing_rules')
  const checks = checked.length
  const fixes = Math.max(0, ...checked.map((call) => call.args.attempt ?? 0))
  return { id: one.id, ...grade(one, { calls, final, text, reply }), checks, fixes, writes: calls.filter((call) => WRITE_TOOLS.includes(call.name)).length, reply }
}

console.error = ((write) => (...args) => (String(args[0]).startsWith('[perf]') ? undefined : write(...args)))(console.error)
console.log = ((write) => (...args) => (String(args[0]).startsWith('[perf]') || String(args[0]).startsWith('[data-keys]') ? undefined : write(...args)))(console.log)
const app = await startApp()
const { readSkillResource } = await import('../../../server/mcp/skills.js')
const system = WITH_SKILL ? `${SYSTEM}\n\n${readSkillResource('skill://x-thread-drafts/SKILL.md')[0].text}` : SYSTEM
const todo = CASES.filter((one) => !ONLY || one.id.startsWith(ONLY)).flatMap((one) => Array.from({ length: RUNS }, () => one))
const rows = []
for (let at = 0; at < todo.length; at += PARALLEL) rows.push(...(await Promise.all(todo.slice(at, at + PARALLEL).map((one) => runCase(app, one, system)))))
await app.close()
console.log(table(rows, `model ${MODEL}, ${WITH_SKILL ? 'with the skill text' : 'tool results only'}`))
if (process.env.EVAL_REPLIES === '1') for (const row of rows) console.log(`\n--- ${row.id}\n${row.reply ?? ''}`)
process.exit(rows.some((row) => row.error) ? 2 : rows.every((row) => row.pass) ? 0 : 1)
