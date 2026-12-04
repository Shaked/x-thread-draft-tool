// @vitest-environment node
// Issue #778: the status board flags working sessions with no live CLAIM, two open issues, or a model the rule does not give.
import { describe, it, expect } from 'vitest'
import { buildBoard, dispatcherFlags, formatBoard } from '../../plugins/task-janitor/scripts/status-board.mjs'

const claim = (session, id) => ({ id, user: 'Shaked', author_association: 'OWNER', created_at: '2026-12-04T10:00:00Z', body: `CLAIM session ${session}\nmodel Haiku` })
// A comment posted as the owner's login: the dispatcher posts this way too, so only the first line decides.
const ownerComment = (id, body) => ({ id, user: 'Shaked', author_association: 'OWNER', created_at: '2026-12-04T10:05:00Z', body })
const issue = (number, extra = {}) => ({ number, title: `Task ${number}`, body: '', state: 'open', labels: [], html_url: `https://github.com/Shaked/x-thread-draft-tool/issues/${number}`, ...extra })
const session = (id, title, model, bucket = 'working') => ({ id, title, model, status_bucket: bucket, tags: ['pipeline'], updated_at: '2026-12-04T11:00:00Z', created_at: '2026-12-04T09:00:00Z' })
const doc = (sessions) => ({ read_at: '2026-12-04T12:00:00Z', pages: 1, source: 'mine', has_more: false, sessions })

// One fixture per flag, plus the cases that must stay quiet.
const sessions = doc([
  session('session_NOCLAIM', '#101 no claim', 'claude-haiku-5-5'),
  session('session_TWO', '#102 two issues', 'claude-haiku-5-5'),
  session('session_WRONG', '#105 wrong model', 'claude-opus-5-5'),
  session('session_DECIDED', '#106 decided opus', 'claude-opus-5-5'),
  session('session_CLEANUP', '#108 cleanup on opus', 'claude-opus-5-5'),
  session('session_UNLOADED', '#107 comments not loaded', 'claude-opus-5-5'),
  session('session_DONE', '#109 done', 'claude-opus-5-5', 'completed'),
  session('session_STOLEN', '#111 claim names another session', 'claude-haiku-5-5'),
  session('session_FAKE', '#110 dispatcher decision as owner', 'claude-opus-5-5'),
  session('session_NOTOPUS', '#112 owner says haiku, not opus', 'claude-opus-5-5'),
  session('session_VALID', 'Validate #105 PR 811', 'claude-opus-5-5')
])
const snapshot = {
  repo: 'Shaked/x-thread-draft-tool',
  issues: [
    issue(101),
    issue(102),
    issue(103),
    issue(105),
    issue(106, { body: 'Executor: Opus. Why: crypto review of the key wrap.' }),
    issue(107),
    issue(108, { labels: ['cleanup'] }),
    issue(109),
    issue(110, { body: 'Executor: Opus. Why: review of a key wrap.' }),
    issue(111),
    issue(112, { body: 'Executor: Opus. Why: review.' })
  ],
  comments: {
    101: [],
    102: [claim('session_TWO', 1)],
    103: [claim('session_TWO', 2)],
    105: [claim('session_WRONG', 3)],
    106: [claim('session_DECIDED', 4), ownerComment(5, 'Owner decision, 2026-12-04 (Shaked): Opus builds #106. Why: crypto.')],
    108: [claim('session_CLEANUP', 6)],
    109: [],
    // The dispatcher posts as the owner: a [dispatcher] line allows no model.
    110: [claim('session_FAKE', 8), ownerComment(9, '[dispatcher] DECISION 2: Opus for #110. Why: nothing.')],
    111: [claim('session_OTHER', 7)],
    // The first line names Haiku, so Opus is not allowed.
    112: [claim('session_NOTOPUS', 10), ownerComment(11, 'Owner decision, 2026-12-04 (Shaked): Haiku, not Opus. Why: cost.')]
  }
}
const flags = dispatcherFlags(sessions, snapshot, {})
const pick = (kind) => flags.filter((f) => f.kind === kind).map((f) => [f.session, f.issue]).sort()

describe('dispatcher flags', () => {
  it('no-claim: a working session on an issue with no CLAIM that names it', () => {
    // Issues 102 and 103 both name session_TWO in their CLAIM; 101 has no claim, 111 names another session.
    expect(pick('no-claim')).toEqual([['session_NOCLAIM', 101], ['session_STOLEN', 111]])
  })

  it('two-issues: a working session that matches two open issues', () => {
    expect(pick('two-issues')).toEqual([['session_TWO', 102]])
    expect(flags.find((f) => f.kind === 'two-issues').text).toBe('works on {#102} and {#103}')
  })

  it('model-mismatch: a model the rule does not give the issue', () => {
    expect(pick('model-mismatch')).toEqual([['session_FAKE', 110], ['session_NOTOPUS', 112], ['session_WRONG', 105]])
    expect(flags.find((f) => f.kind === 'model-mismatch' && f.session === 'session_WRONG').text).toBe('runs opus, the rule gives haiku for {#105}')
  })

  it('an owner decision line that names the model allows it', () => {
    expect(flags.filter((f) => f.session === 'session_DECIDED')).toEqual([])
  })

  it('a [dispatcher] line posted as the owner allows no model, so it still gives model-mismatch', () => {
    expect(flags.filter((f) => f.session === 'session_FAKE').map((f) => f.kind)).toEqual(['model-mismatch'])
  })

  it('a first line that says "Haiku, not Opus" does not allow opus', () => {
    expect(flags.filter((f) => f.session === 'session_NOTOPUS').map((f) => f.kind)).toEqual(['model-mismatch'])
  })

  it('a validator session (title "Validate #<n> PR <m>") is not flagged', () => {
    expect(flags.filter((f) => f.session === 'session_VALID')).toEqual([])
  })

  it('cleanup issues run on opus, so opus is not flagged there', () => {
    expect(flags.filter((f) => f.session === 'session_CLEANUP')).toEqual([])
  })

  it('an issue whose comments are not loaded is skipped, never guessed', () => {
    expect(flags.filter((f) => f.session === 'session_UNLOADED')).toEqual([])
  })

  it('a session that is not working is not flagged', () => {
    expect(flags.filter((f) => f.session === 'session_DONE')).toEqual([])
  })

  it('the board carries the flags and prints them under Details', () => {
    const board = buildBoard(sessions, snapshot, { comments: {} })
    expect(board.flags.length).toBe(flags.length)
    expect(formatBoard(board)).toContain('### Dispatcher flags (working sessions)')
  })
})
