// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// Guard for the label notices that the owner-updates reusable workflow does not send (try-preview, cleanup-pr).
// It runs the sender from the default branch's checkout, only for the owner's labels, with read-only permissions,
// and it never runs code from a pull request branch or puts an event value into shell text.
const WORKFLOW = readFileSync(new URL('../../.github/workflows/notify-label-kinds.yml', import.meta.url), 'utf8')

describe('notify-label-kinds workflow', () => {
  it('runs on a labeled pull request only, never on pull_request_target', () => {
    expect(WORKFLOW).toMatch(/^on:\n\s+pull_request:\s*(#.*)?\n\s+types: \[labeled\]\s*$/m)
    // The comments may name the trigger they avoid; the workflow code must not use it.
    expect(WORKFLOW.replace(/#.*$/gm, '')).not.toMatch(/pull_request_target/)
    expect(WORKFLOW).not.toMatch(/^\s*(issues|schedule|workflow_dispatch):/m)
  })

  it('names the run by the kind and the pull request, so the dedupe key is the run-name', () => {
    expect(WORKFLOW).toMatch(
      /^run-name: notify \$\{\{ github\.event\.label\.name == 'try-preview' && 'preview' \|\| 'needs-you' \}\}:\$\{\{ github\.repository \}\}#\$\{\{ github\.event\.pull_request\.number \}\}:\$\{\{ github\.run_id \}\}$/m,
    )
  })

  it('has read-only permissions only: contents, pull-requests and actions read', () => {
    const block = WORKFLOW.slice(WORKFLOW.indexOf('\npermissions:\n'), WORKFLOW.indexOf('\njobs:\n'))
    expect(block.match(/^ {2}\w[\w-]*: \w+$/gm)).toEqual(['  contents: read', '  pull-requests: read', '  actions: read'])
    expect(WORKFLOW).not.toMatch(/: write\b/)
  })

  it('sends only for the owner and only for the two labels', () => {
    expect(WORKFLOW).toMatch(
      /^ {4}if: github\.event\.sender\.login == github\.repository_owner && \(github\.event\.label\.name == 'try-preview' \|\| github\.event\.label\.name == 'cleanup-pr'\)$/m,
    )
  })

  it('checks out the default branch and the pinned sender, and keeps no checkout credentials', () => {
    expect(WORKFLOW).toMatch(/ref: \$\{\{ github\.event\.repository\.default_branch \}\}/)
    expect(WORKFLOW).toMatch(/repository: Shaked\/ai\n\s+ref: owner-updates-v0\.2\.0/)
    expect(WORKFLOW.match(/persist-credentials: false/g)).toHaveLength(2)
  })

  it('keeps event values out of the shell text: they enter only as environment variables', () => {
    const runs = WORKFLOW.slice(WORKFLOW.indexOf('        run: |'))
    expect(runs).not.toMatch(/\$\{\{/)
    expect(runs).not.toMatch(/secrets\./)
    expect(WORKFLOW).toMatch(/TITLE: \$\{\{ github\.event\.pull_request\.title \}\}/)
    expect(WORKFLOW).toMatch(/BODY: \$\{\{ github\.event\.pull_request\.body \}\}/)
  })

  it('has one run-level secret path: the two Telegram secrets, in the env of the send step', () => {
    const secrets = [...WORKFLOW.matchAll(/secrets\.(\w+)/g)].map((m) => m[1])
    expect(secrets).toEqual(['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'])
  })

  it('sends the preview kind for try-preview and the needs-you kind for cleanup-pr, through the pinned notify.py', () => {
    expect(WORKFLOW).toMatch(/--kind preview --message "\$RUNNER_TEMP\/m\.json" --use-file "\$RUNNER_TEMP\/body\.md" --item "\$NUMBER"/)
    expect(WORKFLOW).toMatch(/--kind needs-you --message "\$RUNNER_TEMP\/m\.json" --item "\$NUMBER"/)
    expect(WORKFLOW).toMatch(/N=\.owner-updates\/plugins\/owner-updates\/skills\/owner-updates\/scripts\/notify\.py/)
  })
})
