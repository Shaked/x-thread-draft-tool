// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// Guard for the label notices that the owner-updates reusable workflow does not send (try-preview, cleanup-pr).
// notify-label-kinds.yml runs for the pull request event: it holds no secret, and only asks main to send.
// notify-kinds-dispatch.yml runs on main: it trusts a plain number and one of two labels, checks the pull request
// itself, reads the two Telegram values from 1Password and sends. Neither runs code from a pull request branch or
// puts an event value or an input into shell text.
const read = (file) => readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8')
const RELAY = read('notify-label-kinds.yml')
const SEND = read('notify-kinds-dispatch.yml')
const runBlocks = (text) => text.split(/\n {8}run: \|\n/).slice(1).map((block) => block.split(/\n {6}- name:/)[0])

describe('notify-label-kinds workflow (the relay on a pull request)', () => {
  it('runs on a labeled pull request only, never on pull_request_target', () => {
    expect(RELAY).toMatch(/^on:\n\s+pull_request:\s*(#.*)?\n\s+types: \[labeled\]\s*$/m)
    // The comments may name the trigger they avoid; the workflow code must not use it.
    expect(RELAY.replace(/#.*$/gm, '')).not.toMatch(/pull_request_target/)
    expect(RELAY).not.toMatch(/^\s*(issues|schedule|workflow_dispatch):/m)
  })

  it('is not named like a notice, so it never counts as one in the dedupe', () => {
    expect(RELAY).toMatch(/^run-name: relay /m)
  })

  it('reads no secret, checks out nothing, and has one write scope: starting the workflow on main', () => {
    expect(RELAY).not.toMatch(/secrets\.|environment:|uses:/)
    expect(RELAY.match(/: write\b/g)).toHaveLength(1)
    expect(RELAY).toMatch(/^ {4}permissions:\n {6}actions: write {2}#[^\n]*$/m)
  })

  it('asks only for the owner and only for the two labels', () => {
    expect(RELAY).toMatch(
      /^ {4}if: github\.event\.sender\.login == github\.repository_owner && \(github\.event\.label\.name == 'try-preview' \|\| github\.event\.label\.name == 'cleanup-pr'\)$/m,
    )
  })

  it('passes the label and the number only, as environment variables', () => {
    expect(RELAY).toMatch(/workflows\/notify-kinds-dispatch\.yml\/dispatches" \\\n\s+-f "ref=\$MAIN" -f "inputs\[label\]=\$LABEL" -f "inputs\[number\]=\$NUMBER"/)
    for (const block of runBlocks(RELAY)) expect(block).not.toMatch(/\$\{\{/)
    expect(RELAY).not.toMatch(/pull_request\.(title|body|html_url|head)/)
  })
})

describe('notify-kinds-dispatch workflow (the sender on main)', () => {
  it('is started by hand or by the relay only, and sends on main only with the environment vault-public', () => {
    expect(SEND).toMatch(/^on:\n {2}workflow_dispatch:\n/m)
    expect(SEND).not.toMatch(/^ {2}(pull_request|pull_request_target|issues|schedule|workflow_run):/m)
    expect(SEND).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'$/m)
    expect(SEND).toMatch(/^ {4}environment:\n {6}name: vault-public\n {6}deployment: false$/m)
  })

  it('names the run by the kind and the pull request, so the dedupe key is the run-name', () => {
    expect(SEND).toMatch(
      /^run-name: notify \$\{\{ inputs\.label == 'try-preview' && 'preview' \|\| 'needs-you' \}\}:\$\{\{ github\.repository \}\}#\$\{\{ inputs\.number \}\}:\$\{\{ github\.run_id \}\}$/m,
    )
    expect(SEND).toMatch(/NOTIFY_WORKFLOW_FILE: notify-kinds-dispatch\.yml/)
  })

  it('has read-only permissions', () => {
    expect(SEND).not.toMatch(/: write\b/)
    expect(SEND).toMatch(/^ {4}permissions:\n {6}contents: read\n {6}pull-requests: read\n {6}issues: read\n {6}actions: read$/m)
  })

  it('trusts a plain number and one of the two labels, then checks the pull request itself', () => {
    expect(SEND).toMatch(/case "\$NUMBER" in ''\|\*\[!0-9\]\*\)/)
    expect(SEND).toMatch(/case "\$LABEL" in try-preview\|cleanup-pr\) ;;/)
    expect(SEND).toMatch(/\[ "\$state" != open \] \|\| \[ "\$has" != true \] \|\| \[ "\$who" != "\$OWNER" \]/)
    expect(SEND).toMatch(/select\(\.event == "labeled" and \.label\.name == \$l\) \| \.actor\.login' \| tail -n 1/)
  })

  it('checks out main and the pinned sender, and keeps no checkout credentials', () => {
    expect(SEND).toMatch(/repository: Shaked\/ai\n\s+ref: owner-updates-v0\.2\.1/)
    expect(SEND.match(/persist-credentials: false/g)).toHaveLength(2)
    expect(SEND).not.toMatch(/ref: \$\{\{/)
  })

  it('keeps inputs and pull request text out of the shell text', () => {
    for (const block of runBlocks(SEND)) expect(block).not.toMatch(/\$\{\{/)
  })

  it('has one secret, the 1Password token, in the env of the send step, after the checks', () => {
    const secrets = [...SEND.matchAll(/secrets\.(\w+)/g)].map((m) => m[1])
    expect(secrets).toEqual(['OP_SERVICE_ACCOUNT_TOKEN'])
    expect(SEND.indexOf('secrets.OP_SERVICE_ACCOUNT_TOKEN')).toBeGreaterThan(SEND.indexOf('- name: Send the label notice'))
    expect(SEND).toMatch(/\. \.github\/telegram-vault\.sh\n/)
  })

  it('sends the preview kind for try-preview and the needs-you kind for cleanup-pr, through the pinned notify.py', () => {
    expect(SEND).toMatch(/--kind preview --message "\$RUNNER_TEMP\/m\.json" --use-file "\$RUNNER_TEMP\/body\.md" --item "\$NUMBER"/)
    expect(SEND).toMatch(/--kind needs-you --message "\$RUNNER_TEMP\/m\.json" --item "\$NUMBER"/)
    expect(SEND).toMatch(/N=\.owner-updates\/plugins\/owner-updates\/skills\/owner-updates\/scripts\/notify\.py/)
  })
})
