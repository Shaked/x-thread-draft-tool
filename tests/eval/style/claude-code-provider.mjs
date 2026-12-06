// promptfoo provider for the style suite: one `claude -p` call per prompt, through Claude Code in the agent's own
// session, so it runs on the Claude subscription. No API key is used: ANTHROPIC_API_KEY is removed from the child.
// The call has no tools, no MCP servers, no project settings and no CLAUDE.md (it runs in an empty temp folder),
// so the only context is the prompt: the style guide and the task.
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const SYSTEM = 'You are a careful front-end engineer. Answer exactly in the format the task asks for. You have no tools.'
const TIMEOUT_MS = 180_000

/** promptfoo sends a rubric as a JSON list of chat messages; a task prompt is plain text. */
export function splitPrompt(prompt) {
  try {
    const messages = JSON.parse(prompt)
    if (Array.isArray(messages) && messages.every((m) => typeof m?.content === 'string')) {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
      const user = messages.filter((m) => m.role !== 'system').map((m) => m.content).join('\n\n')
      return { system: system || SYSTEM, user }
    }
  } catch {
    // Not JSON: a plain prompt.
  }
  return { system: SYSTEM, user: prompt }
}

function runClaude({ system, user, model }) {
  const env = { ...process.env }
  delete env.ANTHROPIC_API_KEY
  const args = ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', system]
  return new Promise((resolve) => {
    const child = spawn('claude', args, { cwd: mkdtempSync(path.join(tmpdir(), 'style-eval-')), env, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    child.on('error', (error) => { clearTimeout(timer); resolve({ error: `claude did not start: ${error.message}` }) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0 && out.trim()) resolve({ output: out.trim() })
      else resolve({ error: `claude -p exited with ${code}: ${(err || out).trim().slice(0, 400)}` })
    })
    child.stdin.end(user)
  })
}

export default class ClaudeCodeProvider {
  constructor(options = {}) {
    this.model = options.config?.model || 'haiku'
    this.label = options.label
  }

  id() {
    return this.label || `claude-code:${this.model}`
  }

  async callApi(prompt) {
    return runClaude({ ...splitPrompt(prompt), model: this.model })
  }
}
