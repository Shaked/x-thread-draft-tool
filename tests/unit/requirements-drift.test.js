// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  parseRequirements,
  evaluate,
  findingsOf,
  formatReport,
  fetchData,
  examples,
  isAgentComment,
  mergesSince,
  MEASURES
} from '../../scripts/requirements-drift.mjs'

// Task 1 of #806: the drift check reads fixtures only. No test reaches GitHub.
// The owner-form row (R5) counts from its cutover. The fixtures are from 2026-12-02, so the tests use an earlier cutover.
const EARLY = '2026-12-01T00:00:00Z'
const REQUIREMENTS_MD = readFileSync(new URL('../../docs/operations/requirements.md', import.meta.url), 'utf8')
const SCRIPT = readFileSync(new URL('../../scripts/requirements-drift.mjs', import.meta.url), 'utf8')
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/requirements-drift/${name}`, import.meta.url), 'utf8'))
const requirements = parseRequirements(REQUIREMENTS_MD)
const early = requirements.map((r) => (r.measure === 'ownerFormFailing' ? { ...r, cutover: EARLY } : r))
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]))

describe('requirements file', () => {
  it('lists R1 to R11, one row each, and every row names what enforces it', () => {
    expect(requirements.map((r) => r.id)).toEqual(Array.from({ length: 11 }, (_, i) => `R${i + 1}`))
    for (const r of requirements) expect(r.enforcedBy).toBeTruthy()
  })

  it('has a floor and a one-line reason for every measured row', () => {
    for (const r of requirements.filter((x) => x.measure)) {
      expect(r.floor).toBeTruthy()
      expect(r.floorReason.length).toBeGreaterThan(10)
      expect(r.floorReason).not.toContain('\n')
    }
  })

  it('the human table names every row id, and only those', () => {
    const tableIds = [...REQUIREMENTS_MD.matchAll(/^\| (R\d+) \|/gm)].map((m) => m[1])
    expect(new Set(tableIds)).toEqual(new Set(requirements.map((r) => r.id)))
  })

  it('the owner-form row has a UTC cutover; a missing or bad cutover throws', () => {
    const r5 = requirements.find((r) => r.measure === 'ownerFormFailing')
    expect(r5.cutover).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    const bad = (row) =>
      `<!-- requirements:begin -->\n\`\`\`json\n${JSON.stringify({ requirements: [{ id: 'R1', short: 'a short name', requirement: 'x', ...row }] })}\n\`\`\`\n<!-- requirements:end -->`
    const row = { enforcedBy: 'none', measure: 'ownerFormFailing', floor: { max: 0 }, floorReason: 'a reason' }
    expect(() => parseRequirements(bad(row))).toThrow(/has no cutover/)
    expect(() => parseRequirements(bad({ ...row, cutover: '2026-12-18 22:00' }))).toThrow(/bad cutover/)
    expect(() => parseRequirements(bad({ ...row, cutover: '2026-12-18T22:00:00Z' }))).not.toThrow()
  })

  it('rejects a row with no check named and a measure with no floor', () => {
    const bad = (row) =>
      `<!-- requirements:begin -->\n\`\`\`json\n${JSON.stringify({ requirements: [{ id: 'R1', short: 'a short name', requirement: 'x', ...row }] })}\n\`\`\`\n<!-- requirements:end -->`
    expect(() => parseRequirements(bad({ enforcedBy: '', measure: null, floorReason: 'a reason' }))).toThrow(/no enforcedBy/)
    expect(() => parseRequirements(bad({ enforcedBy: 'none', measure: 'screenshotsMissing', floor: null, floorReason: 'a reason' }))).toThrow(/no floor/)
    expect(() => parseRequirements(bad({ enforcedBy: 'none', measure: 'changelogMissing', floor: { max: 0 }, floorReason: 'a reason', retired: { date: '2026-12-04' } }))).toThrow(/retired/)
  })
})

describe('passing fixture', () => {
  const rows = byId(evaluate(requirements, fixture('passing.json')))

  it('measures zero misses on every row that has a number', () => {
    const data = fixture('passing.json')
    for (const name of Object.keys(MEASURES)) expect(MEASURES[name](data, { cutover: EARLY }), name).toBe(0)
  })

  it('no measured row fades', () => {
    for (const r of Object.values(rows).filter((x) => x.measure)) expect(r.fading, r.id).toBe(false)
  })

  it('rows with check "none" are findings every week, even when they pass; a retired row is not', () => {
    expect(rows.R4.noCheck).toBe(true)
    expect(rows.R4.finding).toBe(true)
    expect(rows.R3.status).toBe('retired')
    expect(rows.R3.finding).toBe(false)
    expect(findingsOf(Object.values(rows)).map((r) => r.id)).toEqual(['R4', 'R6', 'R8', 'R10'])
  })

  it('the stack-replies drift fixture is the passing report plus the weekly workflow footer, byte for byte', () => {
    const d = fixture('passing.json')
    const footer = '\n---\n_Posted by the weekly requirements drift check (no model). Rows: docs/operations/requirements.md._\n'
    expect(formatReport(evaluate(requirements, d), d) + footer).toBe(readFileSync(new URL('./fixtures/stack-replies/good-drift-report.md', import.meta.url), 'utf8'))
  })
})

describe('fading fixture', () => {
  const data = fixture('fading.json')
  const rows = byId(evaluate(early, data))

  it('counts each miss the fixture was built with', () => {
    expect(MEASURES.screenshotsMissing(data)).toBe(1) // PR 910 changes src/ and has no screenshot line
    expect(MEASURES.changelogMissing(data)).toBe(1) // PR 911 adds no changelog file
    expect(MEASURES.followUpsWithoutIssue(data)).toBe(1) // "none started" has no issue link; "No follow-ups." is not counted
    expect(MEASURES.ownerFormFailing(data, { cutover: EARLY })).toBe(2) // agent handoffs 920 and 921 carry ownerFindings
    expect(MEASURES.underfullBoardLines(data)).toBe(1) // 3 of 5 with no reason; the body's 5 of 5 is full
    expect(MEASURES.handoffsWithoutModels(data)).toBe(1) // HANDOFF 921 has no Models section
  })

  it('marks the fading measured rows as fading', () => {
    for (const id of ['R1', 'R2', 'R4', 'R5', 'R7', 'R8']) expect(rows[id].fading, id).toBe(true)
  })

  it('the same comments before the cutover count 0, so R5 does not fade with the real cutover', () => {
    expect(MEASURES.ownerFormFailing(data, { cutover: '2026-12-10T00:00:00Z' })).toBe(0)
    expect(byId(evaluate(requirements, data)).R5.fading).toBe(false)
  })

  it('does not mark a row fading when it has no number', () => {
    expect(rows.R9.fading).toBe(false)
    expect(rows.R9.value).toBe(null)
    expect(rows.R9.status).toBe('not counted')
  })

  it('builds a report in the stack shape: opener, one checked line, then one Details block with a row per requirement', () => {
    const report = formatReport(evaluate(early, data), data)
    expect(report).toMatch(/^Nothing needed from you\.\n- Counted \d+ numbers from GitHub for 2026-11-27 to 2026-12-04, with GET calls only and no model: checked\.\n/)
    expect(report).toMatch(/^<details><summary>Requirements drift: \d+ of 11 rows need attention \(\d+ fading, \d+ with no check\)<\/summary>$/m)
    expect(report.trimEnd().endsWith('</details>')).toBe(true)
    expect([...report.matchAll(/^## (.+)$/gm)]).toEqual([])
    expect(report).toMatch(/\[R1 screenshot on visible change\]\(/)
    expect(report).toMatch(/\[R1 [^\]]*\]\([^)]*\) \|.*\| fading \|$/m)
    expect(report).toMatch(/\[#910 merged pull request\]\(https:\/\/github\.com\/Shaked\/x-thread-draft-tool\/pull\/910\): no picture line/)
    expect(report).toMatch(/\[#911 merged pull request\]\(https:\/\/github\.com\/Shaked\/x-thread-draft-tool\/pull\/911\): no changelog file/)
    expect(report).not.toMatch(/undefined/)
  })

  it('names up to ten examples per fading row, each with a link; R5 names the first finding, 100 characters at most', () => {
    const found = examples(fixture('fading.json'), evaluate(early, data))
    for (const id of ['R1', 'R2', 'R4', 'R5', 'R7', 'R8']) {
      expect(found[id], id).toBeDefined()
      expect(found[id].total).toBeGreaterThan(0)
      for (const line of found[id].lines) expect(line).toMatch(/\]\(https:\/\/github\.com\//)
    }
    expect(found.R5.lines[0]).toMatch(/: action-first: open with 'What you need to do'/)
    expect(found.R6).toBeUndefined()
    expect(examples(fixture('fading.json'), requirements).R5).toBeUndefined()
  })
})

describe('fetch (fixtures only, no network, GET only)', () => {
  // The fake answers only the paths the script asks for. It never writes.
  const calls = []
  const gh = (path) => {
    calls.push(path)
    if (path.startsWith('repos/Shaked/x-thread-draft-tool/commits?sha=main')) {
      return [
        { sha: '1111111aaaa', commit: { message: 'Merge pull request #900 from x/ui', committer: { date: '2026-12-02T10:00:00Z' } } },
        { sha: '9999999zzzz', commit: { message: 'Fix a typo', committer: { date: '2026-12-02T10:00:00Z' } } }
      ]
    }
    if (path === 'repos/Shaked/x-thread-draft-tool/commits/1111111aaaa') {
      return { files: [{ filename: 'src/ui/Button.jsx', status: 'modified' }, { filename: 'docs/changelogs/x.md', status: 'added' }] }
    }
    if (path.startsWith('repos/Shaked/x-thread-draft-tool/contents/docs/changelogs/x.md')) {
      return { content: Buffer.from('Screenshot: img/button.png\n').toString('base64') }
    }
    if (path.startsWith('repos/Shaked/x-thread-draft-tool/issues/comments?')) {
      return [
        {
          issue_url: 'https://api.github.com/repos/Shaked/x-thread-draft-tool/issues/900',
          user: { login: 'claude' },
          created_at: '2026-12-02T09:00:00Z',
          body: 'CLAIM session session_01ABC | branch claude/900 | model Haiku'
        }
      ]
    }
    if (path.startsWith('search/issues?')) return { items: [] }
    if (path === 'repos/Shaked/x-thread-draft-tool/issues/653') return { body: 'Health (2026-12-04 19:55 UTC): running 5 of 5.' }
    throw new Error(`unexpected path ${path}`)
  }

  it('reads commits, merge files, one changelog, comments and the board through the one gh function', () => {
    const data = fetchData({ now: new Date('2026-12-04T12:00:00Z'), gh })
    expect(data.merges).toHaveLength(1)
    expect(data.merges[0].changelog[0].text).toContain('Screenshot: img/button.png')
    expect(data.comments[0]).toMatchObject({ issue: 900, login: 'claude' })
    expect(data.board.body).toContain('running 5 of 5')
    expect(calls.length).toBeGreaterThan(0)
  })

  it('attaches the stack check to agent comments from the cutover on, and only those', () => {
    const body = (text) => `${text}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_`
    const comment = (created, text) => ({ issue_url: 'https://api.github.com/repos/Shaked/x-thread-draft-tool/issues/5', user: { login: 'claude' }, created_at: created, html_url: '', body: text })
    const feed = (path) => {
      if (path.startsWith('repos/Shaked/x-thread-draft-tool/issues/comments?')) {
        return [comment('2026-12-03T12:00:00Z', body('after cutover')), comment('2026-12-02T12:00:00Z', body('before cutover')), comment('2026-12-03T13:00:00Z', 'a plain comment')]
      }
      if (path.startsWith('search/issues?')) return { items: [] }
      if (path.startsWith('repos/Shaked/x-thread-draft-tool/commits?')) return []
      if (path === 'repos/Shaked/x-thread-draft-tool/issues/653') return { body: '' }
      throw new Error(`unexpected path ${path}`)
    }
    const seen = []
    const data = fetchData({ now: new Date('2026-12-04T12:00:00Z'), gh: feed, check: (text) => { seen.push(text); return ['- fake finding'] }, cutover: '2026-12-03T00:00:00Z' })
    expect(seen).toEqual([body('after cutover')])
    expect(data.comments.map((c) => c.ownerFindings)).toEqual([['- fake finding'], null, null])
    expect(isAgentComment(body('x'))).toBe(true)
    expect(isAgentComment('a plain comment')).toBe(false)
  })

  it('the script names no write method', () => {
    for (const verb of ['POST', 'PATCH', 'PUT', 'DELETE']) expect(SCRIPT).not.toContain(`'${verb}'`)
    expect(SCRIPT).toContain("'-X', 'GET'")
  })
})

describe('board health line as the dispatcher writes it', () => {
  const board = (line) => ({
    fetchedAt: '2026-12-04T12:00:00.000Z',
    from: '2026-11-27T12:00:00.000Z',
    lookback: '2026-11-20T12:00:00.000Z',
    merges: [],
    comments: [],
    board: { body: `MAX_SESSIONS: 5\n${line}` }
  })

  it('counts a free slot with ready work and no reason on the line', () => {
    expect(MEASURES.underfullBoardLines(board('Health (2026-12-04 20:00 UTC): running 3, ready 2, waiting on Shaked 0, queued 0.'))).toBe(1)
  })

  it('does not count a full board, or a board with nothing ready', () => {
    expect(MEASURES.underfullBoardLines(board('Health (2026-12-04 20:00 UTC): running 5, ready 0, waiting on Shaked 0, queued 0.'))).toBe(0)
    expect(MEASURES.underfullBoardLines(board('Health (2026-12-04 20:00 UTC): running 3, ready 0, waiting on Shaked 0, queued 0.'))).toBe(0)
  })
})

describe('fetch refuses a partial list', () => {
  it('throws when a list is still full after the last allowed page', () => {
    const gh = (path) => {
      if (path.startsWith('repos/Shaked/x-thread-draft-tool/commits?')) return []
      if (path.startsWith('repos/Shaked/x-thread-draft-tool/issues/comments?')) {
        return Array.from({ length: 100 }, () => ({ issue_url: 'https://api.github.com/repos/Shaked/x-thread-draft-tool/issues/1', user: { login: 'x' }, created_at: '2026-12-03T00:00:00Z', html_url: '', body: '' }))
      }
      if (path.startsWith('search/issues?')) return { items: [] }
      return { body: '' }
    }
    expect(() => fetchData({ now: new Date('2026-12-04T12:00:00Z'), gh })).toThrow(/refusing a partial list/)
  })

  it('asks for the newest comments first', () => {
    const seen = []
    const gh = (path) => { seen.push(path); return path.startsWith('search/') ? { items: [] } : [] }
    fetchData({ now: new Date('2026-12-04T12:00:00Z'), gh })
    expect(seen.find((p) => p.includes('issues/comments?'))).toMatch(/direction=desc/)
  })
})

describe('merges since the last pass', () => {
  it('uses the 7-day window and says so when no drift issue is closed', () => {
    const data = fixture('passing.json')
    const since = mergesSince(data)
    expect(since.basis).toMatch(/no closed drift issue/)
    expect(since.merges).toHaveLength(2)
  })

  it('lists only merges after the close of the last closed drift issue', () => {
    const data = { ...fixture('passing.json'), lastPassAt: '2026-12-02T12:00:00Z' }
    const since = mergesSince(data)
    expect(since.merges.map((m) => m.message)).toEqual(['Merge pull request #901 from x/docs-refresh'])
    const report = formatReport(evaluate(requirements, data), data)
    expect(report).toMatch(/Merges since the last pass, from the last closed drift issue \(closed 2026-12-02\) \(1\):/)
    expect(report).toMatch(/\[#901 merged pull request\]\(https:\/\/github\.com\/Shaked\/x-thread-draft-tool\/pull\/901\) on 2026-12-03/)
  })
})

describe('fetch when the last pass is older than the window (#806 fix round 2)', () => {
  const now = new Date('2026-12-04T12:00:00Z')
  const LAST = '2026-11-20T10:00:00Z'
  const commit = (sha, message, date) => ({ sha, commit: { message, committer: { date } } })
  const seen = []
  const gh = (path) => {
    seen.push(path)
    if (path.startsWith('search/issues?')) {
      return { items: [{ title: 'Requirements drift (weekly check)', closed_at: LAST }] }
    }
    if (path.startsWith('repos/Shaked/x-thread-draft-tool/commits?sha=main&since=')) {
      return [
        commit('old0000', 'Merge pull request #800 from x/older', '2026-11-22T09:00:00Z'),
        commit('new1111', 'Merge pull request #900 from x/new', '2026-12-02T09:00:00Z')
      ]
    }
    if (path === 'repos/Shaked/x-thread-draft-tool/commits/old0000') throw new Error('old merge detail must not be read')
    if (path === 'repos/Shaked/x-thread-draft-tool/commits/new1111') {
      return { files: [{ filename: 'src/ui/New.jsx', status: 'modified' }, { filename: 'docs/changelogs/x.md', status: 'added' }] }
    }
    if (path.startsWith('repos/Shaked/x-thread-draft-tool/contents/docs/changelogs/x.md')) {
      return { content: Buffer.from('No screenshot line here.\n').toString('base64') }
    }
    if (path.startsWith('repos/Shaked/x-thread-draft-tool/issues/comments?')) return []
    if (path === 'repos/Shaked/x-thread-draft-tool/issues/653') return { body: 'MAX_SESSIONS: 5' }
    throw new Error(`unexpected path ${path}`)
  }

  it('reads commits back to the last pass, but reads files only for the window', () => {
    const data = fetchData({ now, gh })
    expect(seen.some((p) => p.includes(`since=${LAST}`))).toBe(true)
    expect(data.lastPassAt).toBe(LAST)
    expect(data.merges).toHaveLength(2)
    expect(MEASURES.screenshotsMissing(data)).toBe(1) // the in-window merge changes src/ with no screenshot line
    expect(MEASURES.changelogMissing(data)).toBe(0) // the old merge has no changelog, but it is outside the window
    expect(mergesSince(data).merges.map((m) => m.sha)).toEqual(['old0000', 'new1111'])
  })

  it('reads the comments for the window only, not a longer lookback', () => {
    fetchData({ now, gh })
    const comments = seen.find((p) => p.includes('issues/comments?'))
    expect(comments).toContain(`since=${new Date(now.getTime() - 7 * 86400000).toISOString()}`)
  })

  it('a handoff with no CLAIM is not a finding: R3 is retired, so no CLAIM comment is read', () => {
    const handoffGh = (path) => {
      if (path.startsWith('repos/Shaked/x-thread-draft-tool/issues/comments?')) {
        return [{ issue_url: 'https://api.github.com/repos/Shaked/x-thread-draft-tool/issues/77', user: { login: 'claude' }, created_at: '2026-12-03T10:00:00Z', html_url: '', body: 'HANDOFF 77 (no claim) - done\n\n## TL;DR\nDone.' }]
      }
      if (path.startsWith('search/issues?')) return { items: [] }
      if (path.startsWith('repos/Shaked/x-thread-draft-tool/commits?')) return []
      if (path === 'repos/Shaked/x-thread-draft-tool/issues/653') return { body: '' }
      throw new Error(`unexpected path ${path}`)
    }
    const data = fetchData({ now, gh: handoffGh })
    expect(data.claimIssues).toBeUndefined()
    const rows = byId(evaluate(requirements, data))
    expect(rows.R3.status).toBe('retired')
    expect(rows.R3.finding).toBe(false)
    expect(findingsOf(Object.values(rows)).map((r) => r.id)).not.toContain('R3')
    expect(examples(data).R3).toBeUndefined()
  })
})

describe('picture rule: the same as scripts/changelog-check.mjs', () => {
  const data = (merge) => ({ fetchedAt: '2026-12-04T12:00:00.000Z', from: '2026-11-27T12:00:00.000Z', merges: [merge], comments: [], board: { body: '' } })
  const merge = (files, text) => ({ sha: 'abc1234', message: 'Merge pull request #950 from x/a', date: '2026-12-03T10:00:00Z', files: files.map((f) => ({ filename: f, status: 'modified' })), changelog: [{ path: 'docs/changelogs/x.md', text }] })

  it('a page change with a Screens route counts 0', () => {
    expect(MEASURES.screenshotsMissing(data(merge(['src/pages/Settings.jsx'], 'Privacy settings.\n\n## Technical details\nScreens: /settings\n')))).toBe(0)
  })

  it('a server/share change with no picture line counts 1', () => {
    expect(MEASURES.screenshotsMissing(data(merge(['server/share/page.js'], 'Share page wording.\n')))).toBe(1)
  })

  it('"not needed" is refused on a page change, accepted off a page', () => {
    expect(MEASURES.screenshotsMissing(data(merge(['src/pages/Settings.jsx'], 'Minor.\nScreenshot: not needed, minor')))).toBe(1)
    expect(MEASURES.screenshotsMissing(data(merge(['server/mcp/tools.js'], 'Minor.\nScreenshot: not needed, tool text only')))).toBe(0)
  })
})

describe('last pass: the latest close among the drift issues', () => {
  it('picks the latest closed_at, not the first one the search returns', () => {
    const gh = (path) => {
      if (path.startsWith('search/issues?')) {
        return { items: [
          { title: 'Requirements drift (weekly check)', closed_at: '2026-11-20T10:00:00Z' },
          { title: 'Requirements drift (weekly check)', closed_at: '2026-11-25T10:00:00Z' },
          { title: 'Unrelated task', closed_at: '2026-12-01T10:00:00Z' }
        ] }
      }
      if (path.startsWith('repos/Shaked/x-thread-draft-tool/commits?')) return []
      if (path.startsWith('repos/Shaked/x-thread-draft-tool/issues/comments?')) return []
      if (path === 'repos/Shaked/x-thread-draft-tool/issues/653') return { body: '' }
      throw new Error(`unexpected path ${path}`)
    }
    expect(fetchData({ now: new Date('2026-12-04T12:00:00Z'), gh }).lastPassAt).toBe('2026-11-25T10:00:00Z')
  })
})
