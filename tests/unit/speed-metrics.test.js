// @vitest-environment node
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { shouldSkip } from '../../scripts/vercel-ignore.mjs'
import {
  addTrend,
  githubApi,
  measurePull,
  nearestRank,
  median,
  ciCause,
  gateBody,
  overLimit,
  readGate,
  run,
  GATE_TITLE,
  streakFields,
  streakOf,
  summarize,
} from '../../scripts/speed-metrics.mjs'

// Task S5 (#310): the stage math, the kinds, the limits and the output of scripts/speed-metrics.mjs.
// The API sample is a saved, trimmed copy of the GitHub REST shapes, built by hand (no logins, no emails).
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/speed/api.json', import.meta.url), 'utf8'))
const M = Object.fromEntries(FIXTURE.pulls.map((p) => [p.number, p.merge_commit_sha]))
const NOW = Date.parse('2026-11-25T00:00:00Z')

// Answers like the REST client, from the sample. Nothing else is read.
function fakeApi(fixture = FIXTURE) {
  return {
    async recentMergedPulls({ count = 0, sinceMs = 0 }) {
      const list = fixture.pulls
        .filter((p) => p.merged_at && Date.parse(p.merged_at) >= sinceMs)
        .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at))
      return count ? list.slice(0, count) : list
    },
    async pullForMergeSha(sha) {
      return fixture.pulls.find((p) => p.merge_commit_sha === sha) ?? null
    },
    async runsForSha(sha) {
      return fixture.runs[sha] ?? []
    },
    async deploymentsForSha(sha) {
      return fixture.deployments[sha] ?? []
    },
    async deploymentStatuses(id) {
      return fixture.statuses[id] ?? []
    },
    async commitFiles(sha) {
      return fixture.files[sha] ?? []
    },
    // Gate issue (task M7): an in-memory list, so a test can see what the run wrote.
    async jobsForRun(runId) {
      return fixture.jobs?.[runId] ?? []
    },
    async openGateIssue() {
      return gate.issue
    },
    async createGateIssue(body) {
      gate.created.push(body)
      gate.issue = { number: 900, html_url: 'https://github.com/owner/repo/issues/900', body }
      return gate.issue
    },
    async updateGateBody(number, body) {
      gate.updated.push(body)
      gate.issue = { ...gate.issue, body }
      return gate.issue
    },
    async closeGate(number, comment) {
      gate.closed.push(comment)
      gate.issue = null
      return {}
    },
  }
}

// The gate issue as the fake holds it; reset by each test that uses it.
const gate = { issue: null, created: [], updated: [], closed: [] }
const resetGate = (issue = null) => Object.assign(gate, { issue, created: [], updated: [], closed: [] })

const pullByNumber = (n) => FIXTURE.pulls.find((p) => p.number === n)
const measure = (n) => measurePull(pullByNumber(n), fakeApi())

describe('nearest rank and median (plan section 1)', () => {
  it('p90 of 9 values is the largest; of 10 values, the 9th', () => {
    expect(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9], 90)).toBe(9)
    expect(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9)
    expect(nearestRank([], 90)).toBeNull()
  })

  it('median of an even count is the rounded mean of the two middle values', () => {
    expect(median([58, 87, 93, 99])).toBe(90)
    expect(median([5, 1, 3])).toBe(3)
    expect(median([])).toBeNull()
  })
})

describe('stage math for one merged pull request', () => {
  it('PR 101: CI from the first run of each workflow, merge wait, Vercel and smoke', async () => {
    const pr = await measure(101)
    expect(pr.kind).toBe('code')
    expect(pr.stages.ci).toEqual({ running: 93, queue: 2 })
    // The later Net lines run (updated 10:05:00) is waiting, not CI: CI ends at 10:01:35.
    expect(pr.stages.merge).toEqual({ running: 0, wait: 35 })
    expect(pr.stages.vercel).toEqual({ running: 21 })
    expect(pr.stages.smoke).toEqual({ running: 22, queue: 2 })
    expect(pr.total).toBe(136)
    expect(pr.flags).toEqual([])
  })

  it('PR 102: a smoke re-run uses the latest attempt start, and the wait before it is queue time', async () => {
    const pr = await measure(102)
    expect(pr.stages.ci).toEqual({ running: 99, queue: 1 })
    expect(pr.stages.merge.wait).toBe(30)
    expect(pr.stages.vercel.running).toBe(20)
    expect(pr.stages.smoke).toEqual({ running: 20, queue: 90 })
    expect(pr.total).toBe(139)
  })

  it('PR 101: a skipped smoke run from a pending status does not stand in for the real smoke run', async () => {
    const withSkipped = structuredClone(FIXTURE)
    withSkipped.runs[M[101]].unshift({
      id: 2199,
      name: 'Smoke test (deployed)',
      event: 'deployment_status',
      run_attempt: 1,
      conclusion: 'skipped',
      created_at: '2026-11-20T10:02:12Z',
      run_started_at: '2026-11-20T10:02:12Z',
      updated_at: '2026-11-20T10:02:12Z',
    })
    const pr = await measurePull(pullByNumber(101), fakeApi(withSkipped))
    expect(pr.stages.smoke).toEqual({ running: 22, queue: 2 })
  })

  it('PR 103: a merge before CI ended is flagged and its wait is clamped to 0', async () => {
    const pr = await measure(103)
    expect(pr.stages.merge).toEqual({ running: 0, wait: 0 })
    expect(pr.flags).toEqual(['negative_wait'])
    expect(pr.total).toBe(100)
  })

  it('PR 104 is docs-only: only CI counts, and there is no Vercel or smoke stage', async () => {
    const pr = await measure(104)
    expect(pr.kind).toBe('docs')
    expect(pr.stages.ci.running).toBe(79)
    expect(pr.stages.merge.wait).toBe(25)
    expect(pr.stages.vercel).toBeNull()
    expect(pr.stages.smoke).toBeNull()
    expect(pr.total).toBe(79)
  })

  it('PR 105 has no smoke run: flagged, and the total is not computed', async () => {
    const pr = await measure(105)
    expect(pr.stages.vercel.running).toBe(25)
    expect(pr.stages.smoke).toBeNull()
    expect(pr.total).toBeNull()
    expect(pr.flags).toEqual(['missing_smoke'])
  })
})

// Shaked asked for "waiting time not counted" (docs/plans/speed.md section 1): a job's wait for a runner is queue time.
describe('waiting for a runner is queue time, not running time (#576)', () => {
  const at = (s) => new Date(Date.parse('2026-12-23T02:00:00Z') + s * 1000).toISOString()
  const job = (created, started, completed, extra = {}) => ({ runner_id: 7, conclusion: 'success', created_at: at(created), started_at: at(started), completed_at: at(completed), ...extra })
  const ciOf = async (runs, jobs) => {
    const pull = { number: 1, head: { sha: 'head' }, merge_commit_sha: 'merge', merged_at: at(900) }
    const asked = []
    const api = {
      ...fakeApi({ runs: { head: runs.map(([name, end], i) => ({ id: i + 1, name, created_at: at(0), run_started_at: at(0), updated_at: at(end) })) }, deployments: {}, statuses: {}, files: {} }),
      jobsForRun: async (id, filter) => {
        asked.push([id, filter])
        return jobs[id] ?? []
      },
    }
    return { ci: (await measurePull(pull, api)).stages.ci, asked }
  }

  it('jobs that wait 60 s on a busy day count only while they run; the wait is in the queue', async () => {
    const { ci } = await ciOf([['Tests', 135]], { 1: [job(0, 20, 54), job(0, 61, 135)] })
    expect(ci).toEqual({ running: 74, queue: 61 })
  })

  it('a slow job is still slow: with no wait, the running time is the whole stage', async () => {
    const { ci } = await ciOf([['Tests', 140]], { 1: [job(0, 0, 140), job(0, 0, 30)] })
    expect(ci).toEqual({ running: 140, queue: 0 })
  })

  it('a job that needs another one adds to it, and only the two waits are left out', async () => {
    const { ci } = await ciOf([['Tests', 150]], { 1: [job(0, 40, 80), job(81, 100, 150)] })
    expect(ci).toEqual({ running: 90, queue: 60 })
  })

  it('a job follows the last job that ended before it was created, not a longer one that ended earlier', async () => {
    const { ci } = await ciOf([['Tests', 160]], { 1: [job(0, 5, 65), job(0, 40, 70), job(70, 100, 160)] })
    expect(ci).toEqual({ running: 90, queue: 70 })
  })

  // GitHub lists the jobs that did not run again a second time: a new created_at, the old started_at and completed_at.
  it('a re-run adds its own time once: every attempt is read, and copies of jobs that did not run again are dropped', async () => {
    const jobs = [job(0, 5, 75, { conclusion: 'failure' }), job(0, 5, 70), job(0, 6, 60), job(120, 5, 70), job(120, 6, 60), job(120, 130, 200)]
    const { ci, asked } = await ciOf([['Tests', 200]], { 1: jobs })
    expect(ci).toEqual({ running: 140, queue: 60 })
    expect(asked).toEqual([[1, 'all']])
  })

  it('a re-run workflow that ends first is still read when it can be the slowest', async () => {
    const runs = { head: [
      { id: 1, name: 'Tests', created_at: at(0), run_started_at: at(120), updated_at: at(200) },
      { id: 2, name: 'CodeQL', created_at: at(0), run_started_at: at(150), updated_at: at(190) },
    ] }
    const jobs = { 1: [job(120, 120, 200)], 2: [job(0, 0, 100), job(150, 150, 190)] }
    const api = { ...fakeApi({ runs, deployments: {}, statuses: {}, files: {} }), jobsForRun: async (id) => jobs[id] }
    const { stages } = await measurePull({ number: 1, head: { sha: 'head' }, merge_commit_sha: 'merge', merged_at: at(900) }, api)
    expect(stages.ci).toEqual({ running: 140, queue: 60 })
  })

  it('a check that a bot posted on the run, and a skipped job, are not running time', async () => {
    const jobs = [job(0, 6, 80), job(18, 18, 318, { runner_id: null }), job(0, 0, 0, { runner_id: null, conclusion: 'skipped' })]
    expect((await ciOf([['Tests', 84]], { 1: jobs })).ci).toEqual({ running: 74, queue: 10 })
  })

  it('takes the slowest workflow, and reads the jobs only of runs that can still be the slowest', async () => {
    const { ci, asked } = await ciOf([['Tests', 135], ['CodeQL', 110], ['Net lines', 20]], { 1: [job(0, 61, 131)], 2: [job(0, 10, 105)] })
    expect(ci.running).toBe(95)
    expect(asked.map(([id]) => id)).toEqual([1, 2])
  })

  it('a run whose jobs are not listed counts in full', async () => {
    expect((await ciOf([['Tests', 135]], {})).ci).toEqual({ running: 135, queue: 0 })
  })
})

describe('summary and limits', () => {
  it('the code CI p90 is over its 90 s limit; Vercel, smoke and total are within', async () => {
    const records = await Promise.all([101, 102, 103, 104, 105].map(measure))
    const summary = summarize(records)
    expect(summary.code.count).toBe(4)
    expect(summary.code.ci).toMatchObject({ n: 4, median: 90, p90: 99, limit: 90, over: true })
    expect(summary.code.vercel).toMatchObject({ n: 4, p90: 25, limit: 35, over: false })
    expect(summary.code.smoke).toMatchObject({ n: 3, p90: 22, limit: 25, over: false })
    expect(summary.code.total).toMatchObject({ n: 3, p90: 139, limit: 150, over: false })
    expect(summary.docs.count).toBe(1)
    expect(summary.docs.total).toMatchObject({ n: 1, median: 79, limit: 120, over: false })
  })

  it('overLimit names only the stages above their limit, with the value and the limit', () => {
    const record = { kind: 'code', stages: { ci: { running: 80 }, merge: null, vercel: { running: 40 }, smoke: { running: 20 } }, total: 140 }
    expect(overLimit(record)).toEqual([{ stage: 'vercel', value: 40, limit: 35 }])
    expect(overLimit({ ...record, stages: { ...record.stages, vercel: { running: 20 } } })).toEqual([])
  })
})

describe('trend against an earlier run', () => {
  it('a median 30 s higher than 20 % or more is slower; 10 s higher is not', async () => {
    const summary = summarize(await Promise.all([101, 102, 103, 104, 105].map(measure)))
    // current code CI median is 90
    const fromSixty = addTrend(summary, { code: { ci: { median: 60 } } })
    expect(fromSixty.code.ci.change).toEqual({ delta: 30, slower: true })
    const fromEighty = addTrend(summary, { code: { ci: { median: 80 } } })
    expect(fromEighty.code.ci.change).toEqual({ delta: 10, slower: false })
    expect(addTrend(summary, null).code.ci.change).toBeNull()
  })
})

describe('run(): modes, output and the checks', () => {
  function tmp() {
    return mkdtempSync(join(tmpdir(), 'speed-'))
  }

  it('--last 2 takes the two most recent merges', async () => {
    const out = tmp()
    const result = await run(['--last', '2', '--out', out], {}, { api: fakeApi(), now: NOW, log: () => {}, notifyImpl: async () => 'skipped' })
    expect(result.status).toBe('done')
    const doc = JSON.parse(readFileSync(join(out, 'speed.json'), 'utf8'))
    expect(doc.prs.map((p) => p.number)).toEqual([104, 105])
    expect(doc.mode).toBe('last 2')
  })

  it('--last prints the p90 table to the log, so the job log shows the numbers', async () => {
    const lines = []
    await run(['--last', '2', '--out', tmp()], {}, { api: fakeApi(), now: NOW, log: (line) => lines.push(line), notifyImpl: async () => 'skipped' })
    expect(lines.join('\n')).toContain('| Kind | Stage | n | Median | p90 | p90 limit | Over | Change |')
  })

  it('the same sample gives byte-identical speed.json and speed.md', async () => {
    const a = tmp()
    const b = tmp()
    const opts = { api: fakeApi(), now: NOW, log: () => {}, notifyImpl: async () => 'skipped' }
    await run(['--since', '7d', '--out', a], {}, opts)
    await run(['--since', '7d', '--out', b], {}, opts)
    expect(readFileSync(join(a, 'speed.json'), 'utf8')).toBe(readFileSync(join(b, 'speed.json'), 'utf8'))
    expect(readFileSync(join(a, 'speed.md'), 'utf8')).toBe(readFileSync(join(b, 'speed.md'), 'utf8'))
  })

  it('--previous adds the change per stage to the table', async () => {
    const first = tmp()
    const opts = { api: fakeApi(), now: NOW, log: () => {}, notifyImpl: async () => 'skipped' }
    await run(['--last', '5', '--out', first], {}, opts)
    const previous = join(first, 'speed.json')
    writeFileSync(previous, readFileSync(previous, 'utf8').replace('"median": 90', '"median": 60'))
    const second = tmp()
    await run(['--last', '5', '--previous', previous, '--out', second], {}, opts)
    const md = readFileSync(join(second, 'speed.md'), 'utf8')
    expect(md).toMatch(/\| Product code \| CI \| 4 \| 90 s \| 99 s \| 90 s \| yes \| \+30 s \(slower\) \|/)
  })

  it('--merge of a production merge warns for CI 93 s over 90 s, opens the gate issue and sends one alert', async () => {
    resetGate()
    const sent = []
    const logs = []
    const result = await run(['--merge', M[101], '--out', tmp()], { GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '42' }, {
      api: fakeApi(), now: NOW, log: (l) => logs.push(l), notifyImpl: async (m) => sent.push(m),
    })
    expect(result.status).toBe('done')
    expect(logs.filter((l) => l.startsWith('::warning'))).toEqual(['::warning title=Speed budget::#101 CI 93 s is over the limit of 90 s'])
    expect(gate.created).toHaveLength(1)
    expect(gate.created[0]).toContain('<!-- speed-gate {')
    expect(sent).toHaveLength(1)
    expect(sent[0].kind).toBe('alert')
    expect(sent[0].headline.text).toContain('Delivery is slower than its limit: CI checks')
    expect(sent[0].headline.url).toBe('https://github.com/owner/repo/issues/900')
  })

  it('running the same over-limit merge again updates the gate and sends nothing', async () => {
    resetGate()
    const opts = { api: fakeApi(), now: NOW, log: () => {}, notifyImpl: async () => 'skipped' }
    await run(['--merge', M[101], '--out', tmp()], {}, opts)
    const sent = []
    await run(['--merge', M[101], '--out', tmp()], {}, { ...opts, notifyImpl: async (m) => sent.push(m) })
    expect(sent).toEqual([])
    expect(gate.updated).toHaveLength(1)
    expect(gate.created).toHaveLength(1)
  })

  it('closes the gate once it has been within its limits for 24 hours, and sends nothing', async () => {
    const state = { active: true, since: '2026-11-20T10:02:10Z', count: 3, clearSince: '2026-11-24T00:00:00Z' }
    resetGate({ number: 900, html_url: 'https://github.com/owner/repo/issues/900', body: `x\n<!-- speed-gate ${JSON.stringify(state)} -->` })
    // M[105] is a production merge within its limits (no warning), so the gate counts it as clear.
    const sent = []
    await run(['--merge', M[105], '--out', tmp()], {}, { api: fakeApi(), now: Date.parse('2026-11-25T00:00:00Z'), log: () => {}, notifyImpl: async (m) => sent.push(m) })
    expect(sent).toEqual([])
    expect(gate.closed).toHaveLength(1)
    expect(gate.closed[0]).toContain('24 hours')
  })

  it('--merge skips a docs-only merge and an unknown commit', async () => {
    const logs = []
    const opts = { api: fakeApi(), now: NOW, log: (l) => logs.push(l), notifyImpl: async () => 'skipped' }
    expect((await run(['--merge', M[104], '--out', tmp()], {}, opts)).status).toBe('skipped')
    expect((await run(['--merge', 'f'.repeat(40), '--out', tmp()], {}, opts)).status).toBe('skipped')
    expect(logs.length).toBe(2)
  })

  it('--last sends one alert: the stage over its p90 limit, the numbers, the window, and the run link', async () => {
    resetGate()
    const sent = []
    await run(['--last', '5', '--out', tmp()], { GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '42' }, {
      api: fakeApi(), now: NOW, log: () => {}, notifyImpl: async (m) => sent.push(m),
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toEqual({
      kind: 'alert',
      headline: { text: 'Delivery is slower than its limit: CI checks', url: 'https://github.com/owner/repo/actions/runs/42' },
      facts: [
        '1 in 10 merges took 1 min 39 s or more in CI checks. The limit is 1 min 30 s (10 % over), in the last 5 merges since 2026-11-20 10:02 UTC.',
        'Likely cause: not known yet.',
      ],
      links: [{ label: 'What the stages mean', url: 'https://github.com/owner/repo/blob/main/docs/plans/speed.md#1-definitions' }],
    })
    expect(gate.created).toHaveLength(0)
  })

  it('rejects options it does not know and out-of-range numbers', async () => {
    const opts = { api: fakeApi(), now: NOW, log: () => {}, notifyImpl: async () => 'skipped' }
    await expect(run(['--last', '0'], {}, opts)).rejects.toThrow('--last')
    await expect(run(['--merge', 'abc'], {}, opts)).rejects.toThrow('--merge')
    await expect(run(['--delete', 'x'], {}, opts)).rejects.toThrow('bad option')
  })
})

describe('githubApi.recentMergedPulls paging', () => {
  // A fake fetch that serves the pages of pulls by the page query parameter.
  function pagesApi(pages) {
    const fetchImpl = async (url) => {
      const page = Number(new URL(url).searchParams.get('page'))
      return { ok: true, status: 200, json: async () => pages[page - 1] ?? [] }
    }
    return githubApi({ token: 'test-token', repo: 'owner/repo', fetchImpl })
  }
  const at = (ms) => new Date(ms).toISOString()
  const T = Date.parse('2026-11-24T10:00:00Z')

  it('--last 1 keeps paging past old merges that were updated recently (Codex P2)', async () => {
    // Page 1: 100 old merges (merged in October), all updated in the last hour.
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      number: 1000 - i,
      merged_at: '2026-10-01T00:00:00Z',
      updated_at: at(T - i * 1000),
      merge_commit_sha: 'a'.repeat(40),
      head: { sha: 'b'.repeat(40) },
    }))
    // Page 2: yesterday's merge, updated a week ago.
    const newest = { number: 1, merged_at: '2026-11-23T09:00:00Z', updated_at: '2026-11-23T09:00:00Z', merge_commit_sha: 'c'.repeat(40), head: { sha: 'd'.repeat(40) } }
    const api = pagesApi([page1, [newest]])
    const result = await api.recentMergedPulls({ count: 1 })
    expect(result.map((p) => p.number)).toEqual([1])
  })

  it('--last stops paging when the page is old enough, and returns the newest merges', async () => {
    const page = [
      { number: 5, merged_at: '2026-11-20T00:00:00Z', updated_at: '2026-11-21T00:00:00Z', merge_commit_sha: 'e'.repeat(40), head: { sha: 'f'.repeat(40) } },
      { number: 4, merged_at: '2026-11-19T00:00:00Z', updated_at: '2026-11-19T12:00:00Z', merge_commit_sha: 'e'.repeat(40), head: { sha: 'f'.repeat(40) } },
    ]
    const api = pagesApi([page, [{ number: 99, merged_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }]])
    const result = await api.recentMergedPulls({ count: 2 })
    expect(result.map((p) => p.number)).toEqual([5, 4])
  })
})

describe('githubApi retries a GET on 502, 503, 504 and network errors', () => {
  // Answers come from a list: a number is a status, an Error is a network failure. Waits are recorded, never slept.
  function scripted(answers) {
    const calls = []
    const waits = []
    const fetchImpl = async (url, init) => {
      calls.push({ url, method: init?.method ?? 'GET' })
      const next = answers[calls.length - 1]
      if (next instanceof Error) throw next
      return { ok: next === 200, status: next, json: async () => ({ ok: true }) }
    }
    const sleep = async (ms) => {
      waits.push(ms)
    }
    return { api: githubApi({ token: 'test-token', repo: 'owner/repo', fetchImpl, sleep }), calls, waits }
  }

  it('a 502 then a 200 succeeds on the second try, after a 1 s wait', async () => {
    const { api, calls, waits } = scripted([502, 200])
    expect(await api.jobsForRun(1)).toEqual([])
    expect(calls).toHaveLength(2)
    expect(waits).toEqual([1000])
  })

  it('a network error then a 200 succeeds on the second try', async () => {
    const { api, calls, waits } = scripted([new TypeError('fetch failed'), 200])
    await api.jobsForRun(1)
    expect(calls).toHaveLength(2)
    expect(waits).toEqual([1000])
  })

  it('three 503 answers throw the same error text as before, after waits of 1 s and 3 s', async () => {
    const { api, calls, waits } = scripted([503, 503, 503])
    await expect(api.jobsForRun(7)).rejects.toThrow('GitHub API 503 for /actions/runs/7/jobs')
    expect(calls).toHaveLength(3)
    expect(waits).toEqual([1000, 3000])
  })

  it('a 504 is retried too, and a network error on the last try is thrown as it is', async () => {
    const network = new TypeError('fetch failed')
    const { api, calls } = scripted([504, 504, network])
    await expect(api.jobsForRun(7)).rejects.toBe(network)
    expect(calls).toHaveLength(3)
  })

  it('a 404 throws at once, with one call and no wait', async () => {
    const { api, calls, waits } = scripted([404])
    await expect(api.jobsForRun(7)).rejects.toThrow('GitHub API 404 for /actions/runs/7/jobs')
    expect(calls).toHaveLength(1)
    expect(waits).toEqual([])
  })

  it('a plain Error thrown by fetch (such as the rate floor) is rethrown at once: 1 call, no wait', async () => {
    const floor = new Error('rate floor reached')
    const { api, calls, waits } = scripted([floor])
    await expect(api.jobsForRun(7)).rejects.toBe(floor)
    expect(calls).toHaveLength(1)
    expect(waits).toEqual([])
  })

  it('a write (send) makes one call on a 502 and throws, with no retry', async () => {
    const { api, calls, waits } = scripted([502])
    await expect(api.createGateIssue('body')).rejects.toThrow('GitHub API 502 for /issues')
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('POST')
    expect(waits).toEqual([])
  })
})

describe('githubApi.commitFiles renames', () => {
  it('a rename from a deployed path into docs/ keeps the old path, so the merge is not called docs-only', async () => {
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ files: [{ filename: 'docs/llms.txt', previous_filename: 'public/llms.txt' }] }),
    })
    const api = githubApi({ token: 'test-token', repo: 'owner/repo', fetchImpl })
    const files = await api.commitFiles('a'.repeat(40))
    expect(files).toEqual(['docs/llms.txt', 'public/llms.txt'])
    expect(shouldSkip({ VERCEL_ENV: 'production' }, files)).toBe(false)
  })
})

describe('githubApi.commitFiles pages', () => {
  it('a product file on the second page of a large merge is still seen', async () => {
    const pages = [
      Array.from({ length: 100 }, (_, i) => ({ filename: `docs/page-${i}.md` })),
      [{ filename: 'src/app.js' }],
    ]
    const fetchImpl = async (url) => {
      const page = Number(new URL(url).searchParams.get('page'))
      return { ok: true, status: 200, json: async () => ({ files: pages[page - 1] ?? [] }) }
    }
    const api = githubApi({ token: 'test-token', repo: 'owner/repo', fetchImpl })
    const files = await api.commitFiles('a'.repeat(40))
    expect(files).toHaveLength(101)
    expect(shouldSkip({ VERCEL_ENV: 'production' }, files)).toBe(false)
  })
})

describe('the gate: streak, cause and state (task M7, #446)', () => {
  const rec = (number, merged_at, ci, smokeOver = false) => ({
    number,
    kind: 'code',
    merged_at,
    head_sha: `h${number}`,
    stages: { ci: { running: ci }, merge: { wait: 0 }, vercel: { running: 20 }, smoke: { running: smokeOver ? 40 : 10 } },
    total: ci + 30,
  })

  it('the streak counts back from the measured merge, and stops at the first merge within its limits', () => {
    const records = [
      rec(5, '2026-11-24T14:10:00Z', 120), // over
      rec(4, '2026-11-24T13:00:00Z', 80), // within
      rec(3, '2026-11-24T12:00:00Z', 130), // over, but older than the break
    ]
    const streak = streakOf(records, records[0])
    expect(streak.map((r) => r.number)).toEqual([5])
    // A later merge that is not measured yet does not count.
    expect(streakOf(records, records[1])).toEqual([])
  })

  it('the cause is the step furthest above its usual time, in the newest run', async () => {
    const jobs = {
      1: [{ steps: [{ name: 'Install', started_at: '2026-11-24T10:00:00Z', completed_at: '2026-11-24T10:00:20Z' }, { name: 'Fonts', started_at: '2026-11-24T10:00:20Z', completed_at: '2026-11-24T10:01:30Z' }] }],
      2: [{ steps: [{ name: 'Install', started_at: '2026-11-23T10:00:00Z', completed_at: '2026-11-23T10:00:20Z' }, { name: 'Fonts', started_at: '2026-11-23T10:00:20Z', completed_at: '2026-11-23T10:00:30Z' }] }],
    }
    const api = {
      runsForSha: async (sha) => [{ id: sha === 'h5' ? 1 : 2, name: 'Tests', created_at: '2026-11-24T10:00:00Z' }],
      jobsForRun: async (id) => jobs[id],
    }
    // A first over-limit merge (a streak of one): its usual time comes from the recent production merges.
    const newest = rec(5, '2026-11-24T14:10:00Z', 120)
    const recent = [newest, rec(4, '2026-11-24T13:00:00Z', 80)]
    expect(await ciCause(newest, recent, api)).toBe('Fonts took 1 min 10 s against a usual 40 s')
  })

  it('no cause is named when there is only one run to compare', async () => {
    const api = {
      runsForSha: async () => [{ id: 1, name: 'Tests', created_at: '2026-11-24T10:00:00Z' }],
      jobsForRun: async () => [{ steps: [{ name: 'Fonts', started_at: '2026-11-24T10:00:00Z', completed_at: '2026-11-24T10:01:00Z' }] }],
    }
    const only = rec(5, '2026-11-24T14:10:00Z', 120)
    expect(await ciCause(only, [only], api)).toBeNull()
  })

  it('the gate state survives a round trip through the issue body, and a body without it reads as null', () => {
    const state = { active: true, since: '2026-11-24T14:10:00Z', count: 7, clearSince: null }
    expect(readGate(gateBody(state, ['CI checks: 120 s, limit 90 s']))).toEqual(state)
    expect(readGate('no marker here')).toBeNull()
  })
})

describe('the gate keeps a streak that is longer than its window (task M7, #446)', () => {
  it('a streak that reaches the window keeps the earlier start and count of the same streak', async () => {
    const prev = { active: true, since: '2026-11-01T08:00:00Z', count: 52, clearSince: null }
    const window = Array.from({ length: 40 }, (_, i) => ({ merged_at: new Date(Date.parse('2026-11-25T00:00:00Z') - i * 3600000).toISOString(), kind: 'code', stages: { vercel: {} } }))
    expect(streakFields(prev, window, true)).toEqual({ since: '2026-11-01T08:00:00Z', count: 52 })
    // A streak that ends inside the window is measured in full, so its own start is used.
    expect(streakFields(prev, window.slice(0, 3), false).since).toBe(window[2].merged_at)
  })
})

describe('the gate: streak reset and lookups (task M7, #446)', () => {
  const streakRec = (n, at) => ({ number: n, kind: 'code', merged_at: at, head_sha: 'h' + n, merge_sha: 'm' + n, stages: { ci: { running: 120 }, vercel: { running: 20 } }, total: 150 })

  it('a gate that went clear starts a new streak: the old start and count are not kept', () => {
    const prev = { active: true, since: '2026-11-24T14:10:00Z', count: 7, clearSince: '2026-11-25T10:00:00Z' }
    expect(streakFields(prev, [streakRec(9, '2026-11-26T08:00:00Z')], true)).toEqual({ since: '2026-11-26T08:00:00Z', count: 1 })
  })

  it('an unclear streak shorter than the window still counts from its own start', () => {
    const prev = { active: true, since: '2026-11-20T08:00:00Z', count: 7, clearSince: null }
    expect(streakFields(prev, [streakRec(9, '2026-11-26T08:00:00Z')], false)).toEqual({ since: '2026-11-26T08:00:00Z', count: 1 })
  })

  it('a broken gate marker reads as no state', () => {
    expect(readGate('<!-- speed-gate {bad} -->')).toBeNull()
  })

  it('finds the gate issue on page 2 of the open task issues', async () => {
    const gateIssue = { number: 77, title: GATE_TITLE, body: 'b', html_url: 'https://github.com/owner/repo/issues/77' }
    const filler = Array.from({ length: 100 }, (_, i) => ({ number: 1000 + i, title: 'other', body: '' }))
    const fetchImpl = async (url) => {
      const page = Number(new URL(url).searchParams.get('page'))
      const list = page === 1 ? filler : [gateIssue]
      return { ok: true, status: 200, json: async () => list }
    }
    const api = githubApi({ token: 'test-token', repo: 'owner/repo', fetchImpl })
    expect((await api.openGateIssue())?.number).toBe(77)
  })
})
