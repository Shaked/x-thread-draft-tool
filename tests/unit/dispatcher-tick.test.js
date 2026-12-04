// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { checkResult, decide, ensureOwnerMarker, parseState, renderBody, renderTick, shouldWriteMarker, WAKE_TEXT } from '../../scripts/dispatcher-tick.mjs'

const NOW = '2026-12-04T13:00Z'
const MARKER = (name) => `<!-- dispatcher:${name}:begin -->\nold\n<!-- dispatcher:${name}:end -->`
const BODY = [
  'Standing board.',
  MARKER('running'),
  MARKER('health'),
  MARKER('inbox'),
  MARKER('open'),
  '<!-- board-state {"last_id":10,"stop":false,"max":2,"running":[],"ready":[],"queued":[],"questions":{},"open":[]} -->'
].join('\n')

const entry = {
  issue: 770,
  branch: 'claude/770-preview-master-key',
  session: 'session_01AAA',
  started: '2026-12-04T12:56:25Z',
  sha: 'aaaaaaa1',
  checks: null
}

const sample = {
  last_id: 10,
  stop: false,
  max: 2,
  running: [{ ...entry, title: 'Preview works with its own master key', model: 'Opus', session_state: 'working' }],
  ready: [801],
  queued: [],
  open: [{ group: 'Ready', issues: [801, 802] }],
  questions: {
    '#666': {
      text: 'Keep the removed-image rule? Without an answer the image stays.',
      open: true,
      asked: null,
      asked_facts: null,
      facts: 'rule v1',
      said: null
    }
  }
}

const noQuestions = { ...sample, questions: {} }
const kinds = (tick) => tick.events.map((event) => event.kind)

describe('parseState', () => {
  it('throws when the board has no state block', () => {
    expect(() => parseState('no block here')).toThrow(/board-state block not found/)
  })

  it('reads the block and fills the defaults', () => {
    const state = parseState('<!-- board-state {"last_id":5} -->')
    expect(state).toMatchObject({ last_id: 5, stop: false, max: 5, running: [], questions: {} })
  })
})

describe('checkResult', () => {
  it('is null for no runs and for runs still going', () => {
    expect(checkResult(undefined)).toBeNull()
    expect(checkResult([])).toBeNull()
    expect(checkResult([{ status: 'in_progress', conclusion: null }])).toBeNull()
  })

  it('is GREEN when every run succeeded or was skipped, RED otherwise', () => {
    expect(checkResult([
      { name: 'a', status: 'completed', conclusion: 'success' },
      { name: 'b', status: 'completed', conclusion: 'skipped' }
    ])).toBe('GREEN')
    expect(checkResult([
      { name: 'a', status: 'completed', conclusion: 'success' },
      { name: 'b', status: 'completed', conclusion: 'failure' }
    ])).toBe('RED')
  })

  it('does not count a cancelled duplicate as red when a run with the same name succeeded (PR 785 shape)', () => {
    const runs = [
      ...Array.from({ length: 24 }, (_, i) => ({ name: `job ${i}`, id: 100 + i, status: 'completed', conclusion: 'success' })),
      { name: 'job 24', id: 200, status: 'completed', conclusion: 'skipped' },
      { name: 'job 25', id: 201, status: 'completed', conclusion: 'skipped' },
      { name: 'Codex gate', id: 300, status: 'completed', conclusion: 'cancelled' },
      { name: 'Codex gate', id: 301, status: 'completed', conclusion: 'success' }
    ]
    expect(checkResult(runs)).toBe('GREEN')
  })

  it('orders the runs of one name by completion, so the latest run decides', () => {
    const run = (id, conclusion, completed_at, status = 'completed') => ({ name: 'x', id, status, conclusion, completed_at })
    expect(checkResult([run(1, 'success', '2026-12-04T10:00:00Z'), run(2, 'failure', '2026-12-04T11:00:00Z')])).toBe('RED')
    expect(checkResult([run(1, 'failure', '2026-12-04T10:00:00Z'), run(2, 'success', '2026-12-04T11:00:00Z')])).toBe('GREEN')
    expect(checkResult([run(1, 'success', '2026-12-04T10:00:00Z'), run(2, 'cancelled', '2026-12-04T11:00:00Z')])).toBe('GREEN')
    expect(checkResult([run(1, 'success', '2026-12-04T10:00:00Z'), run(2, null, null, 'in_progress')])).toBeNull()
    expect(checkResult([run(1, 'success', '2026-12-04T10:00:00Z'), run(2, 'failure', '2026-12-04T10:30:00Z'),
      run(3, 'cancelled', '2026-12-04T11:00:00Z')])).toBe('RED')
  })

  it('counts a Codex review that has not run yet as ok, and reads the live shape as green', () => {
    const job = (i) => ({ name: `job ${i}`, id: i, status: 'completed', conclusion: i % 9 === 0 ? 'skipped' : 'success' })
    const live = [
      ...Array.from({ length: 28 }, (_, i) => job(i + 1)),
      { name: 'Codex review', id: 999, status: 'completed', conclusion: 'failure',
        summary: 'Codex last reviewed 0f18c51, not this one. Comment `@codex review` on this pull request.' }
    ]
    expect(checkResult(live)).toBe('GREEN')
    expect(checkResult([{ name: 'Codex review', id: 1, status: 'completed', conclusion: 'failure', summary: 'Found 2 issues.' }]))
      .toBe('RED')
  })

  it('uses the latest run of a name when no run of it succeeded, and waits while a run is going', () => {
    expect(checkResult([
      { name: 'x', id: 1, status: 'completed', conclusion: 'failure' },
      { name: 'x', id: 2, status: 'completed', conclusion: 'cancelled' }
    ])).toBe('RED')
    expect(checkResult([
      { name: 'x', id: 1, status: 'completed', conclusion: 'success' },
      { name: 'y', id: 2, status: 'in_progress', conclusion: null }
    ])).toBeNull()
  })
})

describe('decide', () => {
  it('applies a Shaked instruction and ignores other authors, dispatcher posts and footer comments', () => {
    const comments = [
      { id: 11, user: 'Shaked', body: 'MAX_SESSIONS: 3' },
      { id: 12, user: 'someone-else', body: 'STOP: yes' },
      { id: 13, user: 'Shaked', body: '[dispatcher] DECISION x\nSTOP: yes' },
      { id: 14, user: 'Shaked', body: 'PRIORITY: #1\n_Generated by [Claude Code](https://claude.ai/code)_' }
    ]
    const tick = decide({ state: parseState(BODY), comments, now: NOW })
    expect(tick.state).toMatchObject({ max: 3, stop: false, last_id: 14 })
    expect(tick.events.filter((event) => event.kind === 'SHAKED'))
      .toEqual([{ kind: 'SHAKED', ref: 'comment 11', text: 'MAX_SESSIONS: 3' }])
  })

  it('moves a merged item to merged_pending_handoff and frees its slot', () => {
    const state = { ...noQuestions, running: [entry] }
    const pulls = { [entry.branch]: { number: 900, merged: true, closed: false, head_sha: 'bbbbbbb2' } }
    const tick = decide({ state, pulls, now: NOW })
    expect(tick.state.running).toEqual([])
    expect(tick.state.merged_pending_handoff).toEqual([{ issue: 770, pr: 900 }])
    expect(kinds(tick)).toEqual(['DONE', 'FILL', 'ASK'])
    expect(tick.events.find((event) => event.kind === 'FILL').text).toBe('2 free: 0 to start, 2 empty')
  })

  it('reports a new push and a check result once, not on every tick', () => {
    const state = { ...noQuestions, running: [entry] }
    const pulls = { [entry.branch]: { number: 900, merged: false, closed: false, head_sha: 'bbbbbbb2' } }
    const checks = { bbbbbbb2: [{ status: 'completed', conclusion: 'success' }] }
    const first = decide({ state, pulls, checks, now: NOW })
    expect(kinds(first)).toEqual(['NEW', 'GREEN', 'FILL', 'ASK'])
    expect(first.state.running[0]).toMatchObject({ sha: 'bbbbbbb2', checks: 'GREEN' })
    const second = decide({ state: first.state, pulls, checks, now: NOW })
    expect(kinds(second)).not.toContain('NEW')
    expect(kinds(second)).not.toContain('GREEN')
  })

  it('frees the slot of an item whose PR closed without a merge, and reports it once', () => {
    const state = { ...noQuestions, running: [entry] }
    const pulls = { [entry.branch]: { number: 901, merged: false, closed: true, head_sha: 'ccccccc3' } }
    const tick = decide({ state, pulls, now: NOW })
    expect(tick.state.running).toEqual([])
    expect(tick.state.closed_unmerged).toEqual([{ issue: 770, pr: 901 }])
    expect(kinds(tick)).toEqual(['CLOSED', 'FILL', 'ASK'])
    expect(kinds(decide({ state: tick.state, pulls: {}, now: NOW }))).not.toContain('CLOSED')
  })

  it('accepts only PRIORITY, PAUSE, VETO and STOP: yes from a [grokbot] comment', () => {
    const grok = { id: 40, user: 'Shaked', body: '[grokbot] hi\nMAX_SESSIONS: 40\nSTOP: no\nANSWER #9: yes' }
    const ignored = decide({ state: parseState(BODY), comments: [grok], now: NOW })
    expect(ignored.state).toMatchObject({ max: 2, stop: false })
    expect(ignored.events.filter((event) => event.kind === 'SHAKED')).toEqual([])

    const allowed = decide({
      state: parseState(BODY),
      comments: [{ id: 41, user: 'Shaked', body: '[grokbot] ok\nPAUSE #5\nSTOP: yes' }],
      now: NOW
    })
    expect(allowed.state.stop).toBe(true)
    expect(allowed.events.filter((event) => event.kind === 'SHAKED').map((event) => event.text))
      .toEqual(['PAUSE #5', 'STOP: yes'])
  })

  it('recognises a [GrokBot] comment with odd spacing or a zero-width prefix, and limits it', () => {
    for (const body of ['[GrokBot] hi\nMAX_SESSIONS: 5\nSTOP: no\nANSWER #9: yes', '[GROKBOT] hi\nSTOP: no',
      '\u200B[grokbot] hi\nMAX_SESSIONS: 5', '[ grokbot ] hi\nANSWER #9: yes']) {
      const tick = decide({ state: parseState(BODY), comments: [{ id: 60, user: 'Shaked', body }], now: NOW })
      expect(tick.state).toMatchObject({ max: 2, stop: false })
      expect(tick.events.filter((event) => event.kind === 'SHAKED')).toEqual([])
    }
  })

  it('recognises a [grokbot] prefix made of invisible format characters', () => {
    for (const prefix of ['\u2060', '\u00AD', '\uFEFF', '']) {
      const body = `${prefix}[grokbot] hi\nSTOP: no\nANSWER #9: yes`
      const tick = decide({ state: parseState(BODY), comments: [{ id: 80, user: 'Shaked', body }], now: NOW })
      expect(tick.state.stop).toBe(false)
      expect(tick.events.filter((event) => event.kind === 'SHAKED')).toEqual([])
    }
  })

  it('recognises a [grokbot] prefix behind quote marks, emphasis, backticks or combining marks', () => {
    for (const prefix of ['> ', '>> ', '**', '__', '_', '`', '\u034F', '\u3164', '\u115F', '*> `\u2060']) {
      const body = `${prefix}[grokbot] hi\nMAX_SESSIONS: 5\nSTOP: no\nANSWER #9: yes`
      const tick = decide({ state: parseState(BODY), comments: [{ id: 90, user: 'Shaked', body }], now: NOW })
      expect(tick.state).toMatchObject({ max: 2, stop: false })
      expect(tick.events.filter((event) => event.kind === 'SHAKED')).toEqual([])
    }
    const closing = { id: 91, user: 'Shaked', body: '**[grokbot]** hi\nPAUSE #5' }
    expect(decide({ state: parseState(BODY), comments: [closing], now: NOW })
      .events.filter((event) => event.kind === 'SHAKED').map((event) => event.text)).toEqual(['PAUSE #5'])
  })

  it('recognises a [grokbot] prefix of a halfwidth filler, a braille blank, tildes, a hash, a bullet or an HTML tag', () => {
    for (const prefix of ['\uFFA0', '\u2800', '~~', '# ', '- ', '<b>', '<span class="x">', '<br/>']) {
      const body = `${prefix}[grokbot] hi\nMAX_SESSIONS: 5\nSTOP: no\nANSWER #9: yes`
      const tick = decide({ state: parseState(BODY), comments: [{ id: 93, user: 'Shaked', body }], now: NOW })
      expect(tick.state).toMatchObject({ max: 2, stop: false })
      expect(tick.events.filter((event) => event.kind === 'SHAKED')).toEqual([])
    }
  })

  it('ignores invisible characters and spaces inside the brackets of a [grokbot] tag', () => {
    for (const tag of ['[\u200Bgrokbot] hi', '[grokbot\u2060] hi', '[\u00AD grokbot \uFEFF] hi',
      '[\u3164grokbot] hi', '[\u034Fgrokbot] hi', '[\uFFA0grokbot] hi', '[\u2800grokbot] hi']) {
      const body = `${tag}\nMAX_SESSIONS: 5\nSTOP: no`
      const tick = decide({ state: parseState(BODY), comments: [{ id: 94, user: 'Shaked', body }], now: NOW })
      expect(tick.state).toMatchObject({ max: 2, stop: false })
      expect(tick.events.filter((event) => event.kind === 'SHAKED')).toEqual([])
    }
  })

  it('keeps a Shaked line that starts with a tag or a bullet and mentions grokbot later', () => {
    const body = '<b>Note</b> the [grokbot] comment rules\nMAX_SESSIONS: 4'
    const tick = decide({ state: parseState(BODY), comments: [{ id: 95, user: 'Shaked', body }], now: NOW })
    expect(tick.state.max).toBe(4)
    expect(tick.events.filter((event) => event.kind === 'SHAKED').map((event) => event.text))
      .toEqual(['MAX_SESSIONS: 4'])
  })

  it('finishes quickly on a long run of prefix characters that never closes the tag', () => {
    const body = `${'<'.repeat(20000)} ${'- '.repeat(5000)} [grokbot`
    const started = Date.now()
    decide({ state: parseState(BODY), comments: [{ id: 96, user: 'Shaked', body }], now: NOW })
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('keeps a normal Shaked comment that mentions grokbot later as Shaked\'s own instruction', () => {
    const body = 'Check the [grokbot] comment rules first\nMAX_SESSIONS: 4\nANSWER #9: yes'
    const tick = decide({ state: parseState(BODY), comments: [{ id: 92, user: 'Shaked', body }], now: NOW })
    expect(tick.state.max).toBe(4)
    expect(tick.events.filter((event) => event.kind === 'SHAKED').map((event) => event.text))
      .toEqual(['MAX_SESSIONS: 4', 'ANSWER #9: yes'])
  })

  it('never lets a MAX_SESSIONS line fall through to "Apply as written"', () => {
    for (const line of ['MAX_SESSIONS: -3', 'MAX_SESSIONS 40', 'MAX_SESSIONS: 4 0', 'MAX_SESSIONS: 11']) {
      const tick = decide({ state: parseState(BODY), comments: [{ id: 70, user: 'Shaked', body: line }], now: NOW })
      expect(tick.state.max).toBe(2)
      expect(tick.actions.join('\n')).not.toMatch(/as written/)
      expect(tick.actions.join('\n')).toMatch(/is ignored/)
    }
  })

  it('applies MAX_SESSIONS only from 1 to 10, and says so when it ignores one', () => {
    const out = decide({ state: parseState(BODY), comments: [{ id: 50, user: 'Shaked', body: 'MAX_SESSIONS: 40' }], now: NOW })
    expect(out.state.max).toBe(2)
    expect(out.actions.join('\n')).toMatch(/MAX_SESSIONS line "MAX_SESSIONS: 40" is ignored: write MAX_SESSIONS: <1 to 10>/)
    const ok = decide({ state: parseState(BODY), comments: [{ id: 51, user: 'Shaked', body: 'MAX_SESSIONS: 10' }], now: NOW })
    expect(ok.state.max).toBe(10)
  })

  it('asks a question that has no facts, once', () => {
    const state = { ...noQuestions, questions: { '#9': { text: 'Keep it?', open: true, asked: null, asked_facts: null, facts: undefined } } }
    const first = decide({ state, now: NOW })
    expect(kinds(first)).toContain('ASK')
    expect(kinds(decide({ state: first.state, now: NOW }))).not.toContain('ASK')
  })

  it('names the never-list in the fill action', () => {
    const tick = decide({ state: noQuestions, now: NOW })
    const fill = tick.actions.find((action) => action.startsWith('Fill '))
    expect(fill).toMatch(/#391/)
    expect(fill).toMatch(/#165 before 2026-12-17/)
  })

  it('reports an idle child once and starts nothing while STOP is yes', () => {
    const state = { ...noQuestions, stop: true, running: [entry] }
    const tick = decide({ state, sessions: { session_01AAA: 'idle' }, now: NOW })
    expect(kinds(tick)).toEqual(['IDLE'])
    expect(tick.actions.join('\n')).toMatch(/start nothing new/)
    const again = decide({ state: tick.state, sessions: { session_01AAA: 'idle' }, now: NOW })
    expect(kinds(again)).not.toContain('IDLE')
  })

  it('asks an owner question once, again only when its facts change, and not after an answer', () => {
    const first = decide({ state: sample, now: NOW })
    expect(first.events).toContainEqual({ kind: 'ASK', ref: '#666', text: sample.questions['#666'].text })
    expect(first.state.questions['#666']).toMatchObject({ asked: NOW, asked_facts: 'rule v1' })

    const same = decide({ state: first.state, now: NOW })
    expect(kinds(same)).not.toContain('ASK')

    const changed = structuredClone(first.state)
    changed.questions['#666'].facts = 'rule v2'
    expect(kinds(decide({ state: changed, now: NOW }))).toContain('ASK')

    const answered = decide({
      state: first.state,
      comments: [{ id: 20, user: 'Shaked', body: 'ANSWER #666: keep it' }],
      now: NOW
    })
    expect(answered.state.questions['#666']).toMatchObject({ open: false, said: 'keep it' })
    expect(kinds(decide({ state: answered.state, now: NOW }))).not.toContain('ASK')
  })

  it('does not change its input state', () => {
    const before = structuredClone(sample)
    decide({ state: sample, comments: [{ id: 30, user: 'Shaked', body: 'STOP: yes' }], now: NOW })
    expect(sample).toEqual(before)
  })
})

describe('start and slots (plan)', () => {
  const base = { last_id: 0, stop: false, max: 2, running: [], ready: [], queued: [], questions: {}, open: [] }
  const task = (number, extra = {}) => ({
    number,
    title: `Task ${number}`,
    body: '## Done when\nDone.\n\n## Files\nfile.mjs',
    labels: ['task'],
    ...extra
  })
  const reasonsOf = (tick) => tick.state.slots.empty.map((e) => e.reason).join(' ')

  it('fills the free slots from 2 running, one speed-gate issue and two unstarted follow-ups with 3 picks', () => {
    const state = { ...base, max: 5, running: [{ ...entry, issue: 770 }, { ...entry, issue: 771, session: 'session_01BBB' }] }
    const issues = [
      task(900, { body: 'Small follow-up from a Handoff, filed as an issue.' }),
      task(901, { body: 'Small follow-up from a Handoff, filed as an issue.' }),
      task(902, { title: 'Speed gate: delivery is over its limit', body: '' })
    ]
    const tick = decide({ state, issues, now: NOW })
    expect(tick.state.slots.picks.map((p) => [p.issue, p.step])).toEqual([[900, 3], [901, 3], [902, 5]])
    expect(tick.state.slots.empty).toEqual([])
    expect(tick.actions).toContain('PICK slot 5: #902 Speed gate: delivery is over its limit (step 5, speed-gate fix).')
    expect(kinds(tick)).not.toContain('ASK')
  })

  it('says why each slot stays empty when nothing is eligible, and asks Shaked once', () => {
    const issues = [
      task(391),
      task(165),
      task(902, { labels: ['task', 'held'] }),
      task(903, { labels: ['task', 'owner'] }),
      task(904, { labels: ['task', 'parked'] })
    ]
    const tick = decide({ state: base, issues, now: NOW })
    expect(tick.state.slots.picks).toEqual([])
    expect(tick.state.slots.empty.map((e) => e.slot)).toEqual([1, 2])
    const reasons = reasonsOf(tick)
    for (const step of ['step 1 due item', 'step 2 Ready task', 'step 3 unheld task', 'step 4 spec session', 'step 5 speed-gate fix']) {
      expect(reasons).toContain(step)
    }
    expect(reasons).toMatch(/on the never-list/)
    expect(reasons).toMatch(/not before 2026-12-17/)
    expect(reasons).toMatch(/labelled owner/)
    expect(tick.actions).toContain(`EMPTY slot 1: ${tick.state.slots.empty[0].reason}`)

    const asked = decide({ state: base, issues, now: NOW })
    expect(asked.events.filter((e) => e.kind === 'ASK' && e.ref === 'slots')).toHaveLength(1)
    const again = decide({ state: asked.state, issues, now: NOW })
    expect(again.events.filter((e) => e.kind === 'ASK' && e.ref === 'slots')).toHaveLength(0)
  })

  it('never picks #391, an owner, held, parked or needs-a-written-yes issue, and picks #165 only after its date', () => {
    const yes = task(910, { body: 'Needs a written yes from Shaked before it starts.\n\n## Done when\nx\n## Files\ny' })
    const tick = decide({ state: base, issues: [task(391), yes, task(911, { labels: ['task', 'held'] })], now: NOW })
    expect(tick.state.slots.picks).toEqual([])
    expect(decide({ state: base, issues: [task(165)], now: '2026-12-16T09:00Z' }).state.slots.picks).toEqual([])
    expect(decide({ state: base, issues: [task(165)], now: '2026-12-18T09:00Z' }).state.slots.picks.map((p) => p.issue)).toEqual([165])
    expect(decide({ state: base, issues: [task(391)], now: '2026-12-18T09:00Z' }).state.slots.picks).toEqual([])
  })

  it('waits for an open Depends on issue, and skips an issue with an open pull request', () => {
    const issues = [
      task(910, { body: 'Depends on #911.\n\n## Done when\nx\n## Files\ny' }),
      task(911),
      task(912)
    ]
    const tick = decide({ state: base, issues, openBranches: ['claude/912-some-fix'], now: NOW })
    expect(tick.state.slots.picks.map((p) => p.issue)).toEqual([911])
    expect(reasonsOf(tick)).toMatch(/1 an open pull request/)
    // #911 is closed (not in the open issues), so its dependency is met
    const done = decide({ state: base, issues: [task(910, { body: 'Depends on #911.\n\n## Done when\nx\n## Files\ny' })], now: NOW })
    expect(done.state.slots.picks.map((p) => p.issue)).toEqual([910])
  })

  it('skips an issue that an open pull request names as Implements or Part of, on any branch, by exact number', () => {
    const issues = [task(81), task(817), task(818)]
    const bodies = ['Implements #817 Task 1\n\nNot #81.', 'Part of #818']
    const tick = decide({ state: base, issues, openBranches: ['feature/other-name'], openBodies: bodies, now: NOW })
    expect(tick.state.slots.picks.map((p) => p.issue)).toEqual([81])
    expect(reasonsOf(tick)).toMatch(/2 an open pull request/)
    // "#81" is not busy because of a pull request for #817: only #817 and #818 are named.
    const only817 = decide({ state: base, issues: [task(81)], openBodies: ['Implements #817 Task 1'], now: NOW })
    expect(only817.state.slots.picks.map((p) => p.issue)).toEqual([81])
  })

  it('applies the open-pull-request skip to every step, including a due held task and a spec epic', () => {
    const held = task(900, { labels: ['task', 'held'], body: 'Held until 2026-12-01.\n\n## Done when\nx\n## Files\ny' })
    const epic = task(901, { labels: ['epic'], body: 'Spec.' })
    expect(decide({ state: base, issues: [held, epic], now: NOW }).state.slots.picks.map((p) => p.issue)).toEqual([900, 901])
    const named = decide({ state: base, issues: [held, epic], openBodies: ['Implements #900 Task 1', 'Part of #901'], now: NOW })
    expect(named.state.slots.picks).toEqual([])
    expect(reasonsOf(named)).toMatch(/step 1 due item: none \(1 an open pull request\)/)
    expect(reasonsOf(named)).toMatch(/step 4 spec session: none \(1 an open pull request\)/)
  })

  it('picks a spec session for a non-tracker epic with no open task, at most two at once', () => {
    const issues = [{ number: 700, title: 'Epic: a new area', body: '', labels: ['epic'] }, { number: 154, title: 'Tracker', body: '', labels: ['epic'] }]
    const tick = decide({ state: base, issues, now: NOW })
    expect(tick.state.slots.picks).toEqual([{ slot: 1, issue: 700, title: 'Epic: a new area', step: 4, name: 'spec session' }])
    expect(tick.state.slots.empty.map((e) => e.slot)).toEqual([2])
  })

  it('does not pick an issue whose pull request closed without a merge, or an epic that is held, parked or needs a written yes', () => {
    const closed = { ...base, closed_unmerged: [{ issue: 900, pr: 901 }] }
    expect(decide({ state: closed, issues: [task(900)], now: NOW }).state.slots.picks).toEqual([])
    const epics = [
      { number: 700, title: 'Epic held', body: '', labels: ['epic', 'held'] },
      { number: 701, title: 'Epic parked', body: '', labels: ['epic', 'parked'] },
      { number: 702, title: 'Epic yes', body: 'Needs a written yes from Shaked.', labels: ['epic'] }
    ]
    const tick = decide({ state: base, issues: epics, now: NOW })
    expect(tick.state.slots.picks).toEqual([])
    expect(reasonsOf(tick)).toMatch(/1 held/)
    expect(reasonsOf(tick)).toMatch(/1 parked/)
    expect(reasonsOf(tick)).toMatch(/1 needs a written yes/)
  })

  it('does not pick, in the same tick, an issue whose pull request just merged', () => {
    const state = { ...base, running: [{ ...entry, issue: 807, branch: 'claude/807-fix' }] }
    const tick = decide({ state, pulls: { 'claude/807-fix': { number: 900, merged: true, closed: false, head_sha: 'a1' } }, issues: [task(807)], now: NOW })
    expect(kinds(tick)).toContain('DONE')
    expect(tick.state.slots.picks.map((p) => p.issue)).not.toContain(807)
    expect(decide({ state: { ...base, merged_pending_handoff: [{ issue: 807, pr: 900 }] }, issues: [task(807)], now: NOW }).state.slots.picks).toEqual([])
  })

  it('picks a held item only when its Held line holds dates and dependencies alone, and they have passed or closed', () => {
    const pick = (line) => decide({
      state: base,
      issues: [task(950, { labels: ['task', 'held'], body: `${line}\n\n## Done when\nx\n## Files\ny` })],
      now: NOW
    }).state.slots.picks.map((p) => p.issue)
    expect(pick('Held: until 2026-12-01 and Shaked answers the removed-image question')).toEqual([])
    expect(pick('Held: 2026-12-01, then needs the owner yes')).toEqual([])
    expect(pick('Held: until 2026-12-30')).toEqual([])
    expect(pick('Held: until 2026-12-01')).toEqual([950])
    expect(pick('Held: until #123 closes')).toEqual([950])
  })

  it('never picks a held epic, even with a passed date', () => {
    const epic = { number: 960, title: 'Epic held', body: 'Held: until 2026-12-01', labels: ['epic', 'held'] }
    expect(decide({ state: base, issues: [epic], now: NOW }).state.slots.picks).toEqual([])
  })

  it('skips an issue whose body says written yes anywhere in a line', () => {
    const lines = [
      "This needs Shaked's written yes.",
      '**Needs a written yes**',
      'Requires a written yes',
      "Only with the owner's written yes",
      '1. Needs a written yes',
      '> Needs a written yes',
      "- Starts only after Shaked's written yes"
    ]
    for (const line of lines) {
      const body = `${line}\n\n## Done when\nx\n## Files\ny`
      expect(decide({ state: base, issues: [task(970, { body })], now: NOW }).state.slots.picks, line).toEqual([])
    }
  })

  it('asks once, and does not ask again when a slot fills or an unrelated held issue opens', () => {
    const first = decide({ state: base, issues: [], now: NOW })
    expect(first.events.filter((e) => e.kind === 'ASK' && e.ref === 'slots')).toHaveLength(1)
    const filled = { ...first.state, running: [{ ...entry, issue: 770 }] }
    const second = decide({
      state: filled,
      issues: [task(980, { labels: ['task', 'held'], body: 'Held: until 2027-01-01' })],
      now: NOW
    })
    expect(second.events.filter((e) => e.kind === 'ASK' && e.ref === 'slots')).toHaveLength(0)
  })

  it('counts a running open epic toward the two spec sessions, and tells the dispatcher to record kind spec', () => {
    const epics = [700, 701, 702].map((number) => ({ number, title: `Epic ${number}`, body: '', labels: ['epic'] }))
    const state = { ...base, max: 5, running: [{ ...entry, issue: 700 }, { ...entry, issue: 701, branch: 'claude/701-x', session: 'session_01CCC' }] }
    const tick = decide({ state, issues: epics, now: NOW })
    expect(tick.state.slots.picks).toEqual([])
    expect(reasonsOf(tick)).toMatch(/2 spec sessions already running/)
    const one = decide({ state: base, issues: [{ number: 700, title: 'Epic x', body: '', labels: ['epic'] }], now: NOW })
    expect(one.actions.join('\n')).toMatch(/PICK slot 1: #700 .*kind: "spec"/)
  })

  it('does not pick a held issue whose Held line has a non-ASCII word that is not a date', () => {
    const heldPick = (line) => decide({
      state: base,
      issues: [task(951, { labels: ['task', 'held'], body: `${line}\n\n## Done when\nx\n## Files\ny` })],
      now: NOW
    }).state.slots.picks
    expect(heldPick('Held: until 2026-12-01 עד ששקד יאשר')).toEqual([])
    expect(heldPick('Held: 2026-12-01 (שקד)')).toEqual([])
    expect(heldPick('Held: until 2026-12-01')).toHaveLength(1)
  })

  it('blocks a Held line or a Depends on that names an open pull request', () => {
    const held = task(990, { labels: ['task', 'held'], body: 'Held: until #812 merged\n\n## Done when\nx\n## Files\ny' })
    expect(decide({ state: base, issues: [held], openPulls: [812], now: NOW }).state.slots.picks).toEqual([])
    const dependent = task(991, { body: 'Depends on #812.\n\n## Done when\nx\n## Files\ny' })
    expect(decide({ state: base, issues: [dependent], openPulls: [812], now: NOW }).state.slots.picks).toEqual([])
  })

  it('picks a held issue only when every Held line is due', () => {
    const body = 'Held: until 2026-12-01\nHeld: owner decides\n\n## Done when\nx\n## Files\ny'
    expect(decide({ state: base, issues: [task(995, { labels: ['task', 'held'], body })], now: NOW }).state.slots.picks).toEqual([])
  })

  it('skips an issue whose title or body gives a written yes in any form', () => {
    const forms = [
      'written "yes"',
      'written ‘yes’',
      "Shaked's yes",
      "owner's yes",
      'written-yes',
      'written **yes**',
      'written_yes',
      'written `yes`',
      "Shaked's \"yes\"",
      'written _yes_',
      'written __yes__',
      "Shaked's _yes_"
    ]
    // These must not skip: the words are not a written yes.
    for (const line of ['written rules', 'the yes is written', 'yesterday written', 'written yesterday', "Shaked's yesterday"]) {
      const body = `${line}\n\n## Done when\nx\n## Files\ny`
      expect(decide({ state: base, issues: [task(972, { body })], now: NOW }).state.slots.picks, line).toHaveLength(1)
    }
    for (const form of forms) {
      const body = `Starts only after ${form}.\n\n## Done when\nx\n## Files\ny`
      expect(decide({ state: base, issues: [task(970, { body })], now: NOW }).state.slots.picks, form).toEqual([])
    }
    const titled = task(971, { title: 'Needs a written yes from Shaked', body: '## Done when\nx\n## Files\ny' })
    const hyphen = task(973, { title: 'Needs Written-Yes', body: '## Done when\nx\n## Files\ny' })
    expect(decide({ state: base, issues: [hyphen], now: NOW }).state.slots.picks).toEqual([])
    expect(decide({ state: base, issues: [titled], now: NOW }).state.slots.picks).toEqual([])
  })

  it('gives each free slot one health line, with its pick or its reason', () => {
    const tick = decide({ state: base, issues: [task(391)], now: NOW })
    const out = renderBody(BODY, tick.state, NOW)
    expect(out).toContain(`Health (${NOW}): running 0 of 2, waiting on Shaked 1, queued 0.`)
    expect(out.match(/^- Slot \d+ empty: /gm)).toHaveLength(2)
  })

  it('reports a stopped board: nothing starts and each free slot says so', () => {
    const tick = decide({ state: { ...base, stop: true }, issues: [task(900)], now: NOW })
    expect(tick.state.slots.picks).toEqual([])
    expect(reasonsOf(tick)).toBe('STOP is yes: nothing starts STOP is yes: nothing starts')
    expect(kinds(tick)).not.toContain('ASK')
  })
})

describe('renderBody and renderTick', () => {
  it('renders the running row, the health line, the inbox and the open list from the state', () => {
    const out = renderBody(BODY, sample, NOW)
    expect(out).toContain(
      '| [session](https://claude.ai/code/session_01AAA) | [#770](https://github.com/Shaked/x-thread-draft-tool/issues/770) '
      + 'Preview works with its own master key | Opus | working |'
    )
    expect(out).toContain(`Health (${NOW}): running 1 of 2, waiting on Shaked 1, queued 0.`)
    expect(out).toContain('- #666 Keep the removed-image rule? Without an answer the image stays. (asked not yet)')
    expect(out).toContain('- Ready: #801, #802')
    expect(parseState(out)).toEqual(sample)
  })

  it('renders the same body twice and fails when a marker is missing', () => {
    const once = renderBody(BODY, sample, NOW)
    expect(renderBody(once, sample, NOW)).toBe(once)
    expect(() => renderBody('<!-- board-state {} -->', sample, NOW)).toThrow(/no dispatcher markers/)
  })

  it('ends every printed tick with the fixed wake-up text', () => {
    expect(WAKE_TEXT).toBe('Read docs/operations/dispatcher.md, then run node scripts/dispatcher-tick.mjs')
    const text = renderTick({ events: [], actions: [], now: NOW })
    expect(text.trimEnd().split('\n').at(-1)).toBe(WAKE_TEXT)
    expect(text).toContain('EVENT none')
  })
})

describe('owner marker written by the tick', () => {
  let dir
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'tick-marker-'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('creates the marker file, with its parent folder, when it is missing', () => {
    const marker = join(dir, 'nested', 'reply-style-owner')
    ensureOwnerMarker({ REPLY_STYLE_OWNER_MARKER: marker })
    expect(existsSync(marker)).toBe(true)
  })

  it('leaves an existing marker file as it is', () => {
    const marker = join(dir, 'kept')
    writeFileSync(marker, 'old\n')
    ensureOwnerMarker({ REPLY_STYLE_OWNER_MARKER: marker })
    expect(readFileSync(marker, 'utf8')).toBe('old\n')
  })

  it('writes the marker on a live run only', () => {
    expect(shouldWriteMarker({})).toBe(true)
    expect(shouldWriteMarker({ body: 'out.md' })).toBe(true)
    expect(shouldWriteMarker({ snapshot: 'recorded.json' })).toBe(false)
  })

  it('a snapshot run leaves the marker path absent, a live run creates it', () => {
    const env = { REPLY_STYLE_OWNER_MARKER: join(dir, 'tick-live-only', 'reply-style-owner') }
    const replay = { snapshot: 'recorded.json' }
    if (shouldWriteMarker(replay)) ensureOwnerMarker(env)
    expect(existsSync(env.REPLY_STYLE_OWNER_MARKER)).toBe(false)
    if (shouldWriteMarker({})) ensureOwnerMarker(env)
    expect(existsSync(env.REPLY_STYLE_OWNER_MARKER)).toBe(true)
  })

  it('prints one warning line and does not throw when the marker cannot be written', () => {
    const blocker = join(dir, 'a-file')
    writeFileSync(blocker, 'x')
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      expect(() => ensureOwnerMarker({ REPLY_STYLE_OWNER_MARKER: join(blocker, 'marker') })).not.toThrow()
      expect(write).toHaveBeenCalledTimes(1)
      expect(write.mock.calls[0][0]).toMatch(/^dispatcher-tick WARNING: owner marker not written: .+\n$/)
    } finally {
      write.mockRestore()
    }
  })
})
