#!/usr/bin/env node
// Requirements drift check (#806, Task 1). Reads the standing requirements in docs/operations/requirements.md,
// measures each number for the last 7 days from GitHub and reports the rows that fade or have no check.
// No model, no writes: `fetch` only sends GET calls through `gh api`. The weekly janitor workflow posts the one
// drift issue; tests use fixtures and never reach the network.
//
// Usage:
//   node scripts/requirements-drift.mjs fetch > data.json   GitHub GET calls only; prints the data as JSON
//   node scripts/requirements-drift.mjs report data.json    markdown report on stdout (exit 0 even with findings)
//   node scripts/requirements-drift.mjs count data.json     number of findings on stdout

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isPage, isVisible } from './changelog-check.mjs'
import { loadConfig } from '../plugins/reply-style/scripts/config.mjs'
import { lintComment } from '../plugins/reply-style/scripts/reply-lint-comment.mjs'

export const REPO = 'Shaked/x-thread-draft-tool'
export const WINDOW_DAYS = 7
const BOARD_ISSUE = 653
const MAX_PAGES = 20
const MAX_EXAMPLES = 10
const DAY = 86400000
const REQUIREMENTS_URL = new URL('../docs/operations/requirements.md', import.meta.url)
const REQUIREMENTS_LINK = `https://github.com/${REPO}/blob/main/docs/operations/requirements.md`
const PULL_LINK = (n) => `https://github.com/${REPO}/pull/${n}`
const ISSUE_LINK = (n) => `https://github.com/${REPO}/issues/${n}`

// --- Requirements file -------------------------------------------------------------------------------------------

/** Reads the JSON block between the requirements markers and checks each row has what the drift check needs. */
export function parseRequirements(markdown) {
  const match = markdown.match(/<!-- requirements:begin -->\s*```json\s*([\s\S]*?)```\s*<!-- requirements:end -->/)
  if (!match) throw new Error('requirements block not found in docs/operations/requirements.md')
  const { requirements } = JSON.parse(match[1])
  const seen = new Set()
  for (const r of requirements) {
    if (!/^R\d+$/.test(r.id) || seen.has(r.id)) throw new Error(`bad or repeated id: ${r.id}`)
    seen.add(r.id)
    if (!r.short) throw new Error(`${r.id} has no short name for the report`)
    if (!r.floorReason) throw new Error(`${r.id} has no floorReason`)
    if (!r.enforcedBy) throw new Error(`${r.id} has no enforcedBy (use "none" when nothing checks it)`)
    if (r.measure !== null && !(r.measure in MEASURES)) throw new Error(`${r.id} names an unknown measure: ${r.measure}`)
    if (r.measure !== null && !(r.floor && ('max' in r.floor || 'min' in r.floor))) {
      throw new Error(`${r.id} has a measure but no floor`)
    }
  }
  return requirements
}

// --- Measures: pure functions of the fetched data ------------------------------------------------------------------

const inWindow = (createdAt, data) => Date.parse(createdAt) >= Date.parse(data.from)
// Merges inside the 7-day window. The fetch may also hold older merges, for the list since the last pass.
const windowMerges = (data) => data.merges.filter((m) => Date.parse(m.date) >= Date.parse(data.from))
const handoffs = (data) => data.comments.filter((c) => inWindow(c.createdAt, data) && c.body.startsWith('HANDOFF '))
// The picture rule of scripts/changelog-check.mjs (#603, #805), with its own isVisible and isPage: a visible change needs a
// Screenshot line, a `Screens: /<route>` line, or "Screenshot: not needed, <reason>" when no page changes. Image sizes and
// files are not read here, so this measure is textual only.
const SCREENS_LINE = /^Screens: (\/(?!\/)[a-z0-9/_-]*)\s*$/m
const pictureMissing = (m) => {
  if (!m.files.some((f) => isVisible(f.filename))) return false
  const pageChange = m.files.some((f) => isPage(f.filename))
  return !m.changelog.some((c) => {
    if (SCREENS_LINE.test(c.text)) return true
    const shot = (/^Screenshot: (.*)$/m.exec(c.text)?.[1] ?? '').trim()
    if (/^not needed, \S/.test(shot)) return !pageChange
    return /^(img\/\S+|!\[[^\]]*\]\(img\/[^)\s]+\))$/.test(shot)
  })
}
// The reply-style lint of one comment: the check reply-lint-comments runs, with the repository config.
let lintConfig = null
const commentFindings = (body) => {
  lintConfig ??= loadConfig()
  return lintComment(body, lintConfig)
}
// The dispatcher writes `running N, ready N, ...` (dispatcher-tick.mjs renderSections); older lines wrote `running N of M`.
const HEALTH_LINE = /Health \(([^)]*)\): running (\d+)(?: of (\d+))?([^\n]*)/g
const REASON = /\b(because|waiting|nothing|no eligible|paused|held)\b/i
// A line names a follow-up and links no issue or pull request (#n or a /issues/n or /pull/n URL).
const isFollowUpLine = (line) => /follow-?ups?/i.test(line) && !/\bno follow-?ups?\b/i.test(line) && !/#\d+|\/(issues|pull)\/\d+/.test(line)
const commentUrl = (c) => c.url ?? ISSUE_LINK(c.issue)
const hasClaim = (data, issue) =>
  (data.claimIssues || []).includes(issue) || data.comments.some((c) => c.issue === issue && c.body.startsWith('CLAIM session'))
const boardHealthLines = (data) => {
  const sources = [
    { text: data.board.body, url: ISSUE_LINK(BOARD_ISSUE) },
    ...data.comments
      .filter((c) => c.issue === BOARD_ISSUE && inWindow(c.createdAt, data))
      .map((c) => ({ text: c.body, url: commentUrl(c) }))
  ]
  // The session limit is the board setting MAX_SESSIONS (5 when the board has no such line).
  const setting = data.board.body.match(/MAX_SESSIONS: (\d+)/)
  const boardMax = setting ? Number(setting[1]) : 5
  const found = []
  for (const source of sources) {
    for (const m of source.text.matchAll(HEALTH_LINE)) {
      const running = Number(m[2])
      const max = m[3] ? Number(m[3]) : boardMax
      const ready = Number((m[4].match(/ready (\d+)/) || [])[1] ?? 0)
      // The counts in the dispatcher line (waiting on Shaked 0, queued 0) are not reasons: only words are.
      const reason = REASON.test(m[4].replace(/(waiting on Shaked|queued|ready) \d+/g, ""))
      // A free slot with work ready to start, and no reason written on the line, is the gap R7 counts.
      found.push({ running, max, ready, reason, underfull: running < max && ready > 0 && !reason, url: source.url })
    }
  }
  return found
}

export const MEASURES = {
  /** Merged pull requests that change a visible surface and have no picture line (Screenshot, Screens or not needed). */
  screenshotsMissing: (data) => windowMerges(data).filter(pictureMissing).length,
  /** Merged pull requests that add no changelog file. */
  changelogMissing: (data) => windowMerges(data).filter((m) => m.changelog.length === 0).length,
  /** HANDOFF comments in the window whose issue has no CLAIM comment in the lookback. */
  claimsMissing: (data) => handoffs(data).filter((h) => !hasClaim(data, h.issue)).length,
  /** Lines in HANDOFF comments that name a follow-up but link no issue. "No follow-ups" lines are not counted. */
  followUpsWithoutIssue: (data) =>
    handoffs(data).reduce((total, h) => total + h.body.split('\n').filter(isFollowUpLine).length, 0),
  /** Agent comments in the window that fail the reply-style lint (the check reply-lint-comments runs). */
  ownerFormFailing: (data) => data.comments.filter((c) => inWindow(c.createdAt, data) && commentFindings(c.body).length > 0).length,
  /** Board health lines that show fewer running sessions than the maximum and give no reason. Body is the current state. */
  underfullBoardLines: (data) => boardHealthLines(data).filter((h) => h.underfull).length,
  /** HANDOFF comments in the window with no `## Models` section. */
  handoffsWithoutModels: (data) => handoffs(data).filter((h) => !/^## Models$/m.test(h.body)).length
}

// --- Evaluation -----------------------------------------------------------------------------------------------------

/** One row per requirement: its value, whether it fades, and whether no check enforces it. */
export function evaluate(requirements, data) {
  return requirements.map((r) => {
    const value = r.measure ? MEASURES[r.measure](data) : null
    let fading = false
    if (value !== null) fading = 'max' in r.floor ? value > r.floor.max : value < r.floor.min
    const noCheck = r.enforcedBy === 'none'
    let status = 'pass'
    if (value === null) status = 'not counted'
    if (fading) status = 'fading'
    if (noCheck) status = fading ? 'fading, no check' : 'no check'
    return { ...r, value, fading, noCheck, finding: fading || noCheck, status }
  })
}

export const findingsOf = (rows) => rows.filter((r) => r.finding)

/**
 * Up to MAX_EXAMPLES lines for each measured row, each with a link to what caused it. Only rows that fade get lines.
 * Returns { R1: { total, lines: [...] }, ... }.
 */
export function examples(data) {
  const found = {}
  const add = (id, line) => {
    found[id] ??= { total: 0, lines: [] }
    found[id].total += 1
    if (found[id].lines.length < MAX_EXAMPLES) found[id].lines.push(line)
  }
  for (const m of windowMerges(data)) {
    const pr = (m.message.match(/^Merge pull request #(\d+)/) || [])[1]
    const link = pr ? `[#${pr} merged pull request](${PULL_LINK(pr)})` : `\`${m.sha.slice(0, 7)}\``
    if (pictureMissing(m)) add('R1', `- ${link}: no picture line (Screenshot, Screens or not needed)`)
    if (m.changelog.length === 0) add('R2', `- ${link}: no changelog file`)
  }
  for (const h of handoffs(data)) {
    if (!hasClaim(data, h.issue)) add('R3', `- [#${h.issue} handoff without claim](${commentUrl(h)}): no CLAIM comment on this issue`)
    for (const line of h.body.split('\n').filter(isFollowUpLine)) {
      add('R4', `- [#${h.issue} follow-up with no link](${commentUrl(h)}): ${line.trim().slice(0, 100)}`)
    }
    if (!/^## Models$/m.test(h.body)) add('R8', `- [#${h.issue} handoff without models](${commentUrl(h)}): no Models section`)
  }
  for (const c of data.comments) {
    const first = inWindow(c.createdAt, data) ? commentFindings(c.body)[0] : null
    if (first) add('R5', `- [#${c.issue} comment to the owner](${commentUrl(c)}): line ${first.line}, ${first.rule}`)
  }
  for (const h of boardHealthLines(data)) {
    if (h.underfull) add('R7', `- [#${BOARD_ISSUE} board health line](${h.url}): running ${h.running} of ${h.max} with ${h.ready} ready, no reason`)
  }
  return found
}

const cell = (text) => String(text).replace(/\|/g, '/').replace(/\n/g, ' ')
const floorText = (r) => (r.measure === null ? 'none' : 'max' in r.floor ? `at most ${r.floor.max}` : `at least ${r.floor.min}`)

const mergeLine = (m) => {
  const pr = (m.message.match(/^Merge pull request #(\d+)/) || [])[1]
  const link = pr ? `[#${pr} merged pull request](${PULL_LINK(pr)})` : `\`${m.sha.slice(0, 7)}\``
  return `- ${link} on ${m.date.slice(0, 10)}`
}

/** Merges since the last pass: after the close of the last closed drift issue, or the 7-day window when there is none. */
export function mergesSince(data) {
  const since = data.lastPassAt ?? null
  const merges = since ? data.merges.filter((m) => Date.parse(m.date) > Date.parse(since)) : data.merges
  const basis = since ? `the last closed drift issue (closed ${since.slice(0, 10)})` : `the ${WINDOW_DAYS}-day window (no closed drift issue)`
  return { since, merges, basis }
}

/** Markdown report in the reply-style headings. Every row is in the table; findings are named in TL;DR. */
export function formatReport(rows, data) {
  const findings = findingsOf(rows)
  const found = examples(data)
  const lines = []
  lines.push('## TL;DR')
  lines.push(
    `The requirements check read the last ${WINDOW_DAYS} days on GitHub. ${findings.length} of ${rows.length} rows need attention ` +
      `(${rows.filter((r) => r.fading).length} fading, ${rows.filter((r) => r.noCheck).length} with no check).`
  )
  lines.push('Nothing needed from you.')
  lines.push('')
  lines.push('## What you need to do')
  lines.push('Nothing.')
  lines.push('')
  lines.push('## Waiting for')
  lines.push('Nothing.')
  lines.push('')
  lines.push('## Blocked on you')
  lines.push('Nothing.')
  lines.push('')
  lines.push('## Done')
  lines.push(
    `- Counted ${rows.filter((r) => r.measure).length} numbers from GitHub for ${data.from.slice(0, 10)} to ${data.fetchedAt.slice(0, 10)} ` +
      '(checked: GET calls only, no model).'
  )
  lines.push('')
  lines.push('## Details')
  lines.push('| Row | Requirement | Value | Floor | Status |')
  lines.push('|---|---|---|---|---|')
  for (const r of rows) {
    const value = r.value === null ? 'not counted' : r.value
    const label = `[${r.id} ${r.short}](${REQUIREMENTS_LINK})`
    lines.push(`| ${label} | ${cell(r.requirement)} | ${value} | ${floorText(r)} | ${r.status} |`)
  }
  for (const r of rows.filter((x) => found[x.id])) {
    const { total, lines: shown } = found[r.id]
    lines.push('')
    lines.push(`Row [${r.id} ${r.short}](${REQUIREMENTS_LINK}): ${total} to look at${total > shown.length ? `, first ${shown.length} shown` : ''}.`)
    lines.push(...shown)
  }
  const since = mergesSince(data)
  lines.push('')
  lines.push(`Merges since the last pass, from ${since.basis} (${since.merges.length}):`)
  lines.push(...(since.merges.length ? since.merges.map(mergeLine) : ['- none']))
  return lines.join('\n') + '\n'
}

// --- Fetch (GET calls only) -------------------------------------------------------------------------------------------

/** One `gh api` GET call, parsed as JSON. The only place that talks to GitHub. */
export function ghApi(path) {
  const out = execFileSync('gh', ['api', '-X', 'GET', path], { encoding: 'utf8', maxBuffer: 64 << 20 })
  return JSON.parse(out)
}

/**
 * Follows `page=` until a short page. `--paginate` is avoided: it can stop silently. A list that is still full
 * after MAX_PAGES is refused, not returned short: a partial list would make the measures pass on missing data.
 */
function listAll(gh, path) {
  const sep = path.includes('?') ? '&' : '?'
  const out = []
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const items = gh(`${path}${sep}per_page=100&page=${page}`)
    out.push(...items)
    if (items.length < 100) return out
  }
  throw new Error(`${path}: more than ${MAX_PAGES} pages of 100; refusing a partial list`)
}

/**
 * Collects the data the measures read. Every call is a GET. The last pass is read first: commits reach back to it
 * when it is older than the window, so "merges since the last pass" is complete. Files and changelog text are read
 * for window merges only. Comments are read for the window; each handoff issue's CLAIM comments are read directly,
 * since a claim can be older than the window.
 */
export function fetchData({ now = new Date(), gh = ghApi } = {}) {
  const from = new Date(now.getTime() - WINDOW_DAYS * DAY).toISOString()
  const query = `repo:${REPO} is:issue is:closed label:task in:title "Requirements drift"`
  // Search cannot sort by close time: take the newest closed drift issues by update time, then the latest close.
  const closed = gh(`search/issues?q=${encodeURIComponent(query)}&sort=updated&order=desc&per_page=20`)
  const lastClosed = (closed.items || [])
    .filter((i) => i.title.startsWith('Requirements drift') && i.closed_at)
    .sort((x, y) => Date.parse(y.closed_at) - Date.parse(x.closed_at))[0]
  const lastPassAt = lastClosed?.closed_at ?? null
  const since = lastPassAt && Date.parse(lastPassAt) < Date.parse(from) ? lastPassAt : from
  // Merge commits only (never squash). Files come from the commit, so the workflow needs no pull-requests permission.
  const merges = []
  for (const c of listAll(gh, `repos/${REPO}/commits?sha=main&since=${since}`)) {
    if (!c.commit.message.startsWith('Merge pull request #')) continue
    const date = c.commit.committer.date
    if (Date.parse(date) < Date.parse(from)) {
      merges.push({ sha: c.sha, message: c.commit.message, date, files: [], changelog: [] })
      continue
    }
    const detail = gh(`repos/${REPO}/commits/${c.sha}`)
    const files = (detail.files || []).map((f) => ({ filename: f.filename, status: f.status }))
    const changelog = []
    for (const f of files) {
      if (f.filename.startsWith('docs/changelogs/') && f.status === 'added') {
        const file = gh(`repos/${REPO}/contents/${f.filename}?ref=${c.sha}`)
        changelog.push({ path: f.filename, text: Buffer.from(file.content, 'base64').toString('utf8') })
      }
    }
    merges.push({ sha: c.sha, message: c.commit.message, date, files, changelog })
  }
  const comments = listAll(gh, `repos/${REPO}/issues/comments?since=${from}&sort=created&direction=desc`).map((c) => ({
    issue: Number(c.issue_url.split('/').pop()),
    login: c.user?.login ?? null,
    createdAt: c.created_at,
    url: c.html_url,
    body: c.body || ''
  }))
  const handoffIssues = [...new Set(comments.filter((c) => c.body.startsWith('HANDOFF ')).map((c) => c.issue))]
  const claimIssues = handoffIssues.filter((n) => listAll(gh, `repos/${REPO}/issues/${n}/comments`).some((c) => (c.body || '').startsWith('CLAIM session')))
  const board = gh(`repos/${REPO}/issues/${BOARD_ISSUE}`)
  return {
    fetchedAt: now.toISOString(),
    from,
    since,
    lastPassAt,
    merges,
    comments,
    claimIssues,
    board: { body: board.body || '' }
  }
}

// --- Command line -----------------------------------------------------------------------------------------------------

export function main(argv = process.argv.slice(2)) {
  const [command, file] = argv
  if (command === 'fetch') {
    process.stdout.write(JSON.stringify(fetchData(), null, 1) + '\n')
    return
  }
  if (command !== 'report' && command !== 'count') {
    process.stderr.write('usage: requirements-drift.mjs fetch | report <data.json> | count <data.json>\n')
    process.exitCode = 2
    return
  }
  const requirements = parseRequirements(readFileSync(REQUIREMENTS_URL, 'utf8'))
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const rows = evaluate(requirements, data)
  if (command === 'report') process.stdout.write(formatReport(rows, data))
  else process.stdout.write(`${findingsOf(rows).length}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
