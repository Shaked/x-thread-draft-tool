// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { evaluate } from './helpers/gh-expression.js'

// Guard for task J2 (#461): the weekly janitor stays read-only with minimal permissions.
const W = readFileSync(new URL('../../.github/workflows/janitor-weekly.yml', import.meta.url), 'utf8')
const code = W.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')

describe('weekly janitor workflow', () => {
  it('has minimal permissions: contents read, issues write, nothing else, and no job-level permissions', () => {
    expect(code.match(/^\s*permissions:/gm)).toHaveLength(1)
    expect(code).not.toMatch(/write-all|read-all/)
    const block = code.match(/^permissions:\n((?:[ \t]+.+\n)+)/m)[1].trim().split('\n').map((l) => l.trim())
    expect(block.sort()).toEqual(['contents: read', 'issues: write'])
  })

  it('runs on a weekly schedule and by hand', () => {
    expect(code).toMatch(/^\s*- cron: '\d+ \d+ \* \* \d'$/m)
    expect(code).toMatch(/^\s+workflow_dispatch:/m)
  })

  // The job `if:` condition, read line by line (not a nested regex): the lines between `if: >-` and `runs-on:`.
  const jobIf = (source) => {
    const lines = source.split('\n')
    const from = lines.findIndex((l) => /^\s+if: >-$/.test(l))
    const to = lines.findIndex((l, i) => i > from && /^\s+runs-on:/.test(l))
    expect(from).toBeGreaterThan(-1)
    return lines.slice(from + 1, to).filter((l) => !/^\s*#/.test(l)).join(' ').replace(/\s+/g, ' ').trim()
  }
  // The same context a run has: a schedule event has no `repository`; a manual run has it (default branch main).
  const run = (cond, { event = 'workflow_dispatch', ref = 'refs/heads/main', value, dryRun = false } = {}) =>
    evaluate(cond, {
      vars: value === undefined ? {} : { JANITOR_AUTO: value },
      inputs: event === 'schedule' ? {} : { dry_run: dryRun },
      github: { event_name: event, ref, event: event === 'schedule' ? {} : { repository: { default_branch: 'main' } } }
    })

  it('runs by default and turns off with off or false (any case): the condition, evaluated with GitHub rules', () => {
    const cond = jobIf(code)
    // Unset is null in an `if:`; a variable set to nothing is ''. 0 is not an off value (documented).
    for (const value of [undefined, '', 'on', 'ON', 'true', 'TRUE', '1', 'no', '0']) {
      for (const event of ['schedule', 'workflow_dispatch']) {
        for (const dryRun of [true, false]) expect(run(cond, { event, value, dryRun }), `${event} ${JSON.stringify(value)} dry_run ${dryRun}`).toBe(true)
      }
    }
    for (const value of ['off', 'OFF', 'Off', 'false', 'FALSE', 'False']) {
      for (const event of ['schedule', 'workflow_dispatch']) {
        for (const dryRun of [true, false]) expect(run(cond, { event, value, dryRun }), `${event} ${value} dry_run ${dryRun}`).toBe(false)
      }
    }
  })

  it('a manual run from another branch or a tag is skipped, whatever the variable says', () => {
    const cond = jobIf(code)
    // `refs/heads/main-x`, `refs/tags/main` and `refs/heads/feature/main` catch a `contains(github.ref, 'main')` mutant.
    for (const ref of ['refs/heads/other', 'refs/heads/main-x', 'refs/tags/main', 'refs/tags/v1', 'refs/heads/feature/main', 'refs/pull/5/merge']) {
      for (const value of [undefined, 'on', 'off']) {
        for (const dryRun of [true, false]) expect(run(cond, { ref, value, dryRun }), `${ref} ${value} dry_run ${dryRun}`).toBe(false)
      }
    }
  })

  it('the condition of the first version skipped every run: the evaluator shows why', () => {
    // From the merge 0ce9153: an unset variable is null, null is coerced to 0 and equals "0" in the list.
    const old = "!contains(fromJSON('[\"off\",\"false\",\"0\"]'), vars.JANITOR_AUTO) && " +
      "(github.event_name == 'schedule' || github.ref == format('refs/heads/{0}', github.event.repository.default_branch))"
    expect(run(old, { event: 'schedule' })).toBe(false)
    expect(run(old, { value: 'on' })).toBe(true)
  })

  it('pins every action by commit sha', () => {
    const uses = [...code.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1])
    expect(uses.length).toBeGreaterThan(0)
    for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/)
  })

  it('only reads (fetch and report) and only comments: no close, label, edit or delete', () => {
    expect(code).toContain('janitor.mjs fetch')
    expect(code).toContain('janitor.mjs report')
    expect(code).toContain('gh issue comment')
    expect(code).not.toMatch(/gh issue (close|edit|delete|reopen)|gh label|gh api\s+-X|--method|issues\/\d+\/labels/)
    expect(code).not.toMatch(/secrets\./)
  })

  it('wraps the report in the status-report template and lints it with --template', () => {
    for (const h of ['TL;DR', 'What you need to do', 'Waiting for', 'Blocked on you', 'Done', 'Details']) expect(code).toContain(`## ${h}`)
    expect(code).toMatch(/reply-lint\.mjs --template /)
  })

  it('cuts a long report by whole lines, closes an open code block, and does not claim a model wrote it', () => {
    expect(code).toContain("sed '$d'")
    expect(code).toMatch(/grep -c '\^```'/)
    expect(code).toContain('Posted by the weekly janitor workflow')
    expect(code).not.toMatch(/Generated by/)
  })

  it('lints the report before it posts it, and never echoes the token', () => {
    expect(code.indexOf('reply-lint.mjs')).toBeGreaterThan(-1)
    expect(code.indexOf('reply-lint.mjs')).toBeLessThan(code.indexOf('gh issue comment'))
    expect(code).not.toMatch(/echo[^\n]*GH_TOKEN/)
  })
  // #806 Task 1: the drift step makes one GitHub write, a comment on the open drift issue or a new issue. Its reads are GETs.
  it('the drift step writes only the drift issue: a comment on an open one, or a new one; its one read is a GET', () => {
    const step = code.slice(code.indexOf('- name: Open or update the drift issue'))
    expect(step).toMatch(/if: steps\.drift\.outputs\.findings != '0' && env\.DRY_RUN != 'true'/)
    const calls = step.split('\n').filter((l) => /\bgh (api|issue)\b/.test(l))
    expect(calls).toHaveLength(3)
    const [list, comment, create] = calls
    expect(list).toMatch(/gh api "repos\/\$REPO\/issues\?state=open&labels=task/)
    expect(list).toMatch(/startswith\(\\"Requirements drift\\"\)/)
    expect(list).not.toMatch(/ -[fFX]\b/)
    expect(comment).toMatch(/gh api "repos\/\$REPO\/issues\/\$NUM\/comments" -F body=@/)
    expect(create).toMatch(/gh api "repos\/\$REPO\/issues" -f title=/)
    expect(create).toMatch(/-f "labels\[\]=task"/)
  })

  // The task janitor is the stack's (Shaked/ai) at a pinned commit: a sparse checkout with no credentials kept.
  it('checks out the stack at a 40-hex commit, sparse to the janitor skill, and keeps no credentials', () => {
    const step = code.slice(code.indexOf('- name: Check out the task janitor'), code.indexOf('- name: Set up Node'))
    expect(step).toMatch(/uses: actions\/checkout@[0-9a-f]{40}/)
    expect(step).toMatch(/^\s*repository: Shaked\/ai$/m)
    expect(step).toMatch(/^\s*ref: [0-9a-f]{40}$/m)
    expect(step).toMatch(/^\s*path: \.stack$/m)
    expect(step).toMatch(/^\s*sparse-checkout: plugins\/task-janitor\/skills\/task-janitor$/m)
    expect(step).toMatch(/^\s*persist-credentials: false$/m)
  })

  // The janitor runs from that checkout, and the report issue comes from .claude/task-janitor.json (not the agent kit).
  it('runs the janitor from the pinned checkout and reads the report issue from .claude/task-janitor.json', () => {
    expect(code.indexOf('- name: Check out the task janitor')).toBeLessThan(code.indexOf('janitor.mjs fetch'))
    expect(code).toContain('node .stack/plugins/task-janitor/skills/task-janitor/scripts/janitor.mjs fetch')
    expect(code).toContain('node .stack/plugins/task-janitor/skills/task-janitor/scripts/janitor.mjs report')
    expect(code).not.toMatch(/(^|[^/\w.-])scripts\/janitor\.mjs/m)
    const post = code.slice(code.indexOf('- name: Post it on the reports issue'), code.indexOf('- name: Print the report'))
    expect(post).toContain("readFileSync('.claude/task-janitor.json','utf8')).reportIssue")
    expect(post).not.toContain('agent-kit')
  })

})
