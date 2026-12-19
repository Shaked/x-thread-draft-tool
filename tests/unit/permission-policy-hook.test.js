// @vitest-environment node
// The permission policy hook (issue 696): a never-list match is denied, everything else is silent, a broken policy is silent.
// Fake data, no network, no model.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterAll, describe, expect, it } from 'vitest'
import { decide, parsePolicy, run } from '../../scripts/permission-policy-hook.mjs'
import cases from './fixtures/permission-policy-cases.json'

const POLICY_TEXT = readFileSync('docs/operations/permission-policy.md', 'utf8')
const policy = parsePolicy(POLICY_TEXT)
// Fake secrets are built here so no secret-shaped text sits in the repository.
const FAKES = {
  '{{GH_TOKEN}}': 'ghp_' + 'a1B2'.repeat(9),
  '{{PRIVATE_KEY}}': '-----BEGIN ' + 'RSA PRIVATE KEY-----',
}
const fill = (s) => Object.entries(FAKES).reduce((acc, [k, v]) => acc.replaceAll(k, v), s)
const call = (command, tool = 'Bash') => ({ tool_name: tool, tool_input: { command } })

const dir = mkdtempSync(join(tmpdir(), 'perm-hook-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const policyFile = (text) => { const f = join(dir, `p${Math.random()}.md`); writeFileSync(f, text); return f }

function cli(stdin, args = []) {
  const r = spawnSync('node', ['scripts/permission-policy-hook.mjs', ...args], { input: stdin, encoding: 'utf8' })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

// True when `text` holds any 10 characters in a row of the secret: a part of it counts as a leak.
const leaks = (text, secret) => Array.from({ length: secret.length - 9 }, (_, i) => secret.slice(i, i + 10)).some((w) => text.includes(w))

describe('the leak check', () => {
  it('catches the whole token, the first 30 characters and a middle part, and passes a clean log', () => {
    const token = FAKES['{{GH_TOKEN}}']
    expect(leaks(`log ${token}`, token)).toBe(true)
    expect(leaks(`log ${token.slice(0, 30)}`, token)).toBe(true)
    expect(leaks(`log ${token.slice(12, 24)}`, token)).toBe(true)
    expect(leaks('{"hook":"permission-policy","decision":"deny","rule":"never-secret"}', token)).toBe(false)
  })
})

describe('policy block', () => {
  it('ties each rule to its numbered item in section 3 of the doc, and the reason cites it', () => {
    const section3 = POLICY_TEXT.slice(POLICY_TEXT.indexOf('## 3. Never'), POLICY_TEXT.indexOf('## 4.'))
    const subject = { 'never-delete-branch': /branch/i, 'never-other-repo': /repository/i, 'never-secret': /secret/i, 'never-janitor-run': /janitor/i }
    for (const r of policy.never) {
      const n = /^3\.(\d+)$/.exec(r.policy)?.[1]
      expect(n, `${r.id} policy number`).toBeTruthy()
      const item = new RegExp(`^${n}\\. (.*(?:\\n   .*)*)`, 'm').exec(section3)?.[1]
      expect(item, `${r.id}: item ${n} of section 3`).toMatch(subject[r.id])
      expect(r.reason).toMatch(new RegExp(`^Policy 3\\.${n}:`))
    }
  })

  it('is read from the policy doc', () => {
    expect(policy.allowedRepo).toBe('Shaked/x-thread-draft-tool')
    expect(policy.never.map((r) => r.id)).toEqual(['never-delete-branch', 'never-other-repo', 'never-secret', 'never-janitor-run'])
  })
})

describe('deny cases', () => {
  it.each(cases.deny)('$name', ({ command, rule }) => {
    const d = decide(call(fill(command)), policy)
    expect(d.decision).toBe('deny')
    expect(d.rule).toBe(rule)
    expect(d.reason).toMatch(/^Policy \d/)
  })
})

describe('silent cases', () => {
  it.each(cases.silent)('$name', ({ command }) => {
    expect(decide(call(command), policy).decision).toBe('silent')
  })
  it('ignores tools other than Bash', () => {
    expect(decide(call('git push --delete origin x', 'Read'), policy).decision).toBe('silent')
  })
})

describe('the process', () => {
  it('denies with the PreToolUse answer and logs one line without the command', () => {
    const r = cli(JSON.stringify(call('git push origin --delete SECRETMARKER')))
    expect(r.code).toBe(0)
    expect(JSON.parse(r.out).hookSpecificOutput).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' })
    const lines = r.err.trim().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0])).toMatchObject({ hook: 'permission-policy', tool: 'Bash', decision: 'deny', rule: 'never-delete-branch' })
    expect(r.err).not.toContain('SECRETMARKER')
  })

  it.each(['\u000b', '\u000c', '\u00a0', '\u2028', '\u3000', '\ufeff'])('does not hang on the space character U+%s', (ch) => {
    const r = spawnSync('node', ['scripts/permission-policy-hook.mjs'], {
      input: JSON.stringify(call(`echo a${ch}b`)), encoding: 'utf8', timeout: 3000, maxBuffer: 1 << 20,
    })
    expect(r.signal).toBeNull()
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('')
  }, 6000)

  it('stays silent on a normal command and logs it', () => {
    const r = cli(JSON.stringify(call('npm test')))
    expect(r).toMatchObject({ code: 0, out: '' })
    expect(JSON.parse(r.err.trim())).toMatchObject({ decision: 'silent' })
  })

  it('never logs a secret that is in the command', () => {
    const r = cli(JSON.stringify(call(fill('echo {{GH_TOKEN}}'))))
    const token = FAKES['{{GH_TOKEN}}']
    expect(leaks(r.err, token)).toBe(false)
    expect(leaks(r.out, token)).toBe(false)
    expect(Object.keys(JSON.parse(r.err.trim()))).toEqual(['hook', 'at', 'tool', 'decision', 'rule']) // nothing else is logged
  })

  it('stays silent on empty stdin and on input that is not JSON', () => {
    expect(cli('')).toMatchObject({ code: 0, out: '' })
    const bad = cli('{nope')
    expect(bad).toMatchObject({ code: 0, out: '' })
    expect(bad.err).toMatch(/not JSON/)
  })

  it.each([
    ['a policy file that is not there', join(dir, 'missing.md')],
    ['a doc with no block', policyFile('# nothing here\n')],
    ['a block with broken JSON', policyFile('<!-- permission-policy:begin -->\n```json\n{ broken\n```\n<!-- permission-policy:end -->')],
    ['a block of the wrong version', policyFile('<!-- permission-policy:begin -->\n```json\n{"version":9,"allowedRepo":"a/b","never":[]}\n```\n<!-- permission-policy:end -->')],
  ])('stays silent with a warning for %s, even for a delete', (_name, file) => {
    const r = cli(JSON.stringify(call('git push origin --delete x')), ['--policy', file])
    expect(r.code).toBe(0)
    expect(r.out).toBe('')
    expect(r.err).toMatch(/cannot use docs\/operations\/permission-policy\.md/)
    expect(r.err).toMatch(/policy-unreadable/)
  })

  it('skips a rule with an unknown check and keeps the others', () => {
    const block = JSON.stringify({ version: 1, allowedRepo: 'a/b', never: [
      { id: 'x', check: 'nope', reason: 'r' },
      { id: 'never-delete-branch', check: 'delete-branch', reason: 'Policy 3.10: no' },
    ] })
    const r = cli(JSON.stringify(call('git push --delete origin x')), ['--policy', policyFile(`<!-- permission-policy:begin -->\n\`\`\`json\n${block}\n\`\`\`\n<!-- permission-policy:end -->`)])
    expect(r.out).toContain('"deny"')
    expect(r.err).toMatch(/unknown check "nope"/)
  })

  it('catches an internal error and stays silent', () => {
    const errs = []
    const code = run([], { stdin: () => { throw new Error('boom') }, stdout: () => errs.push('out'), stderr: (s) => errs.push(s) })
    expect(code).toBe(0)
    expect(errs.join('\n')).toMatch(/internal error/)
    expect(errs).not.toContain('out')
  })

  it('--dry-run prints the decision for a file and for stdin, and logs nothing', () => {
    const f = join(dir, 'call.json')
    writeFileSync(f, JSON.stringify(call('git push origin --delete x')))
    const a = cli('', ['--dry-run', f])
    expect(JSON.parse(a.out)).toMatchObject({ tool: 'Bash', decision: 'deny', rule: 'never-delete-branch' })
    expect(a.err).toBe('')
    const b = cli(JSON.stringify(call('npm test')), ['--dry-run'])
    expect(JSON.parse(b.out)).toMatchObject({ decision: 'silent', rule: 'none', reason: null })
    expect(b.err).toBe('')
  })
})

describe('the pinned merge allow', () => {
  const sha = 'a'.repeat(40)
  const merge = `gh api -X PUT repos/Shaked/x-thread-draft-tool/pulls/12/merge -f merge_method=merge -f sha=${sha}`
  it('allows the exact merge, with or without the jq line', () => {
    expect(decide(call(merge), policy).decision).toBe('allow')
    expect(decide(call(`${merge} --jq '.merged,.sha'`), policy).decision).toBe('allow')
    expect(decide(call(merge.replace('Shaked/x-thread-draft-tool', 'shaked/X-Thread-Draft-Tool')), policy).decision).toBe('allow')
  })
  it('prints an allow decision from the hook', () => {
    const r = cli(JSON.stringify(call(merge)))
    expect(JSON.parse(r.out).hookSpecificOutput.permissionDecision).toBe('allow')
  })
  it.each([
    ['another repository', merge.replace('Shaked/x-thread-draft-tool', 'Shaked/other')],
    ['a short sha', merge.replace(sha, 'abc123')],
    ['an empty sha', merge.replace(sha, '')],
    ['another merge method', merge.replace('merge_method=merge', 'merge_method=squash')],
    ['a flag after the sha', `${merge} -f merge_method=squash`],
    ['an input file', `${merge} --input body.json`],
    ['another jq', `${merge} --jq '.'`],
    ['a chained command', `${merge}; rm -rf /tmp/x`],
    ['a pipe', `${merge} | sh`],
    ['a newline', `${merge}\necho hi`],
    ['another endpoint', `gh api -X PUT repos/Shaked/x-thread-draft-tool/contents/a.txt -f x=/pulls/1/merge -f merge_method=merge -f sha=${sha}`],
    ['a collaborator', `gh api -X PUT repos/Shaked/x-thread-draft-tool/collaborators/eve -f permission=admin -f x=/pulls/1/merge -f merge_method=merge -f sha=${sha}`],
    ['gh pr merge', 'gh pr merge 12'],
    ['a leading space', ` ${merge}`],
  ])('does not allow %s', (_name, command) => {
    expect(decide(call(command), policy).decision).not.toBe('allow')
  })
})
