#!/usr/bin/env node
// Speed metrics (epic #273, task S5 = #310, plan docs/plans/speed.md sections 1, 4 and 5).
// Node 20, no dependencies. Reads only the GitHub REST API (GITHUB_TOKEN, GITHUB_REPOSITORY).
//
// Modes:
//   --last <N>      the N most recent merged pull requests (default 50)
//   --since <D>d    every merge of the last D days
// Options:
//   --previous <file>  a speed.json from an earlier run: adds the change per stage
//   --out <dir>        where speed.json and speed.md are written (default speed-metrics)
//
// Stages: (a) CI, (b) merge wait, (c) Vercel, (d) smoke. Running time and queue time are kept apart;
// the queue is reported but is not part of the target. Output is deterministic: keys sorted, whole
// seconds, pull requests sorted by number, no timestamps.
// A slow merge is not reported here: scripts/ops-emit.mjs stores every merge's stages, and the daily check reads them.
// --last writes one alert (OWNER_UPDATE_FILE) when a stage's p90 is over its limit.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { shouldSkip } from './vercel-ignore.mjs'

// The alert data for the owner-updates sender (kind alert): the headline cut to 60 characters, the numbers and the cause
// as facts (300 characters each at most), and at most two links. The workflow sends it with notify.py.
export function alertData({ headline, url, numberLine = '', causeLine = '', links = [] }) {
  const cut = (text, n) => (Array.from(text).length > n ? `${Array.from(text).slice(0, n - 1).join('')}…` : text)
  return {
    kind: 'alert',
    headline: { text: cut(headline, 60), url },
    facts: [numberLine, causeLine].filter(Boolean).map((line) => cut(line, 300)),
    links: links.slice(0, 2),
  }
}

// Writes the alert to OWNER_UPDATE_FILE, which the workflow sends. Nothing when the variable is unset.
export function writeAlert(data, env) {
  if (!env.OWNER_UPDATE_FILE) return 'skipped'
  writeFileSync(env.OWNER_UPDATE_FILE, JSON.stringify(data))
  return 'written'
}

export const CI_WORKFLOWS = ['Tests', 'Security', 'CodeQL', 'Net lines']
export const SMOKE_WORKFLOW = 'Smoke test (deployed)'
// p90 limits in seconds (plan section 1). A docs-only change has stage (a) only, so it has ci and total.
export const LIMITS = {
  code: { ci: 90, vercel: 35, smoke: 25, total: 150 },
  docs: { ci: 120, total: 120 },
}
const STAGE_LABEL = { ci: 'CI', merge_wait: 'Merge wait', vercel: 'Vercel', smoke: 'Smoke', total: 'Total' }
const STAT_STAGES = ['ci', 'merge_wait', 'vercel', 'smoke', 'total']

const secs = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 1000)
const minDate = (dates) => dates.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a))
const maxDate = (dates) => dates.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
const earliest = (items, key = 'created_at') =>
  [...items].sort((a, b) => Date.parse(a[key]) - Date.parse(b[key]) || a.id - b.id)[0] ?? null

// Nearest rank: the value at position ceil(percent/100 × n) of the sorted list, 1-based.
export function nearestRank(values, percent) {
  const s = [...values].sort((a, b) => a - b)
  if (s.length === 0) return null
  return s[Math.ceil((percent * s.length) / 100) - 1]
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b)
  if (s.length === 0) return null
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

// Sorted keys at every level, so the same input gives the same bytes.
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys(value[k])]))
  return value
}
export const stableJson = (value) => `${JSON.stringify(sortKeys(value), null, 2)}\n`

// Running seconds of some workflow runs: their longest chain of jobs, without the time a job waits for a runner (plan
// section 1). A job follows the last job of its run that ended before it was created, so `needs` and re-runs count. A
// re-run lists the jobs it did not run again as copies, created after they started: those are dropped.
// Only jobs with a runner count: GitHub also lists checks that a bot posted, and skipped jobs. A run with none counts in
// full. Only a run that can still be the longest has its jobs read.
async function runningSecs(runs, start, api, filter) {
  let longest = 0
  for (const run of [...runs].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))) {
    if (secs(run.created_at, run.updated_at) <= longest) continue
    const jobs = (await api.jobsForRun(run.id, filter)).filter((j) => j.runner_id && j.completed_at && Date.parse(j.started_at) >= Date.parse(j.created_at))
    const chains = []
    for (const job of jobs.sort((a, b) => Date.parse(a.completed_at) - Date.parse(b.completed_at))) {
      const before = chains.filter((c) => Date.parse(c.end) <= Date.parse(job.created_at)).at(-1)
      chains.push({ end: job.completed_at, running: secs(job.started_at, job.completed_at) + (before?.running ?? 0) })
    }
    longest = Math.max(longest, ...(chains.length ? chains.map((c) => c.running) : [secs(start, run.updated_at)]))
  }
  return longest
}

// Measures one merged pull request. `api` is the client from githubApi() or a test fake.
export async function measurePull(pr, api) {
  const flags = []
  const runs = await api.runsForSha(pr.head.sha)
  const firsts = CI_WORKFLOWS.map((name) => earliest(runs.filter((r) => r.name === name))).filter(Boolean)

  let ci = null
  let ciEnd = null
  if (firsts.some((r) => r.name === 'Tests')) {
    const start = minDate(firsts.map((r) => r.run_started_at))
    ciEnd = maxDate(firsts.map((r) => r.updated_at))
    const running = await runningSecs(firsts, start, api, 'all')
    ci = { running, queue: secs(minDate(firsts.map((r) => r.created_at)), ciEnd) - running }
  } else flags.push('missing_ci')

  let merge = null
  if (ciEnd) {
    const raw = secs(ciEnd, pr.merged_at)
    if (raw < 0) flags.push('negative_wait')
    merge = { running: 0, wait: Math.max(0, raw) }
  }

  const files = await api.commitFiles(pr.merge_commit_sha)
  const kind = shouldSkip({ VERCEL_ENV: 'production' }, files) ? 'docs' : 'code'

  let vercel = null
  let smoke = null
  let total = null
  if (kind === 'docs') {
    total = ci ? ci.running : null
  } else {
    const deployments = (await api.deploymentsForSha(pr.merge_commit_sha)).filter((d) => d.environment === 'Production')
    const successes = []
    for (const d of deployments) successes.push(...(await api.deploymentStatuses(d.id)).filter((s) => s.state === 'success'))
    let successAt = null
    if (successes.length) {
      successAt = earliest(successes).created_at
      vercel = { running: secs(pr.merged_at, successAt) }
    } else flags.push('missing_vercel')

    // The production smoke run starts after the deployment's success status. Earlier deployment_status
    // runs (pending, in progress) can be skipped by the workflow's job condition, so they are not it.
    const mergeRuns = await api.runsForSha(pr.merge_commit_sha)
    const run = successAt
      ? earliest(
          mergeRuns.filter(
            (r) =>
              r.name === SMOKE_WORKFLOW &&
              r.event === 'deployment_status' &&
              r.conclusion !== 'skipped' &&
              r.conclusion !== 'cancelled' &&
              Date.parse(r.created_at) >= Date.parse(successAt),
          ),
        )
      : null
    if (run) {
      // The latest attempt only (a re-run); the wait before it is queue time.
      const running = await runningSecs([run], run.run_started_at, api, 'latest')
      smoke = { running, queue: secs(run.created_at, run.updated_at) - running }
    } else flags.push('missing_smoke')

    if (ci && vercel && smoke) total = ci.running + vercel.running + smoke.running
  }

  return {
    number: pr.number,
    kind,
    merged_at: pr.merged_at,
    head_sha: pr.head.sha,
    merge_sha: pr.merge_commit_sha,
    stages: { ci, merge, vercel, smoke },
    total,
    flags: flags.sort(),
  }
}

export async function measureAll(pulls, api) {
  const records = []
  for (const pr of pulls) records.push(await measurePull(pr, api))
  return records.sort((a, b) => a.number - b.number)
}

// Summary per kind: n, median, nearest-rank p90, the p90 limit and whether the p90 is over it.
export function summarize(records) {
  const out = {}
  for (const kind of ['code', 'docs']) {
    const rs = records.filter((r) => r.kind === kind)
    const pick = (get) => rs.map(get).filter((v) => v !== null && v !== undefined)
    const stat = (values, limit) => {
      const p90 = nearestRank(values, 90)
      return { n: values.length, median: median(values), p90, limit: limit ?? null, over: typeof limit === 'number' && p90 !== null && p90 > limit }
    }
    const lim = LIMITS[kind]
    out[kind] = {
      count: rs.length,
      ci: stat(pick((r) => r.stages.ci?.running), lim.ci),
      merge_wait: stat(pick((r) => r.stages.merge?.wait)),
      vercel: kind === 'code' ? stat(pick((r) => r.stages.vercel?.running), lim.vercel) : null,
      smoke: kind === 'code' ? stat(pick((r) => r.stages.smoke?.running), lim.smoke) : null,
      total: stat(pick((r) => r.total), lim.total),
    }
  }
  return out
}

// Adds the change of the median against an earlier summary. `slower`: at least 20 % and at least 10 s higher.
export function addTrend(summary, previous) {
  const out = {}
  for (const kind of Object.keys(summary)) {
    out[kind] = { count: summary[kind].count }
    for (const stage of STAT_STAGES) {
      const cur = summary[kind][stage]
      const prev = previous?.[kind]?.[stage]
      if (!cur) {
        out[kind][stage] = null
        continue
      }
      let change = null
      if (cur.median !== null && prev?.median !== null && prev?.median !== undefined) {
        const delta = cur.median - prev.median
        change = { delta, slower: prev.median > 0 && delta >= 10 && cur.median >= prev.median * 1.2 }
      }
      out[kind][stage] = { ...cur, change }
    }
  }
  return out
}

const signed = (d) => (d > 0 ? `+${d} s` : d < 0 ? `${d} s` : '0 s')
const cell = (v) => (v === null || v === undefined ? '-' : `${v} s`)

export function renderMarkdown({ mode, summary, prs }) {
  const lines = ['# Speed metrics', '', `Mode: ${mode}. Merged pull requests: ${prs.length}.`, '']
  lines.push('| Kind | Stage | n | Median | p90 | p90 limit | Over | Change |', '|---|---|---|---|---|---|---|---|')
  for (const kind of ['code', 'docs']) {
    for (const stage of STAT_STAGES) {
      const st = summary[kind][stage]
      if (!st) continue
      const kindLabel = kind === 'code' ? 'Product code' : 'Docs-only'
      const change = st.change ? `${signed(st.change.delta)}${st.change.slower ? ' (slower)' : ''}` : '-'
      lines.push(`| ${kindLabel} | ${STAGE_LABEL[stage]} | ${st.n} | ${cell(st.median)} | ${cell(st.p90)} | ${cell(st.limit)} | ${st.over ? 'yes' : 'no'} | ${change} |`)
    }
  }
  lines.push('', '| PR | Kind | CI | Merge wait | Vercel | Smoke | Total | Waiting | Flags |', '|---|---|---|---|---|---|---|---|---|')
  for (const pr of prs) {
    const s = pr.stages
    const flags = pr.flags.length ? pr.flags.join(', ') : '-'
    lines.push(`| #${pr.number} | ${pr.kind} | ${cell(s.ci?.running)} | ${cell(s.merge?.wait)} | ${cell(s.vercel?.running)} | ${cell(s.smoke?.running)} | ${cell(pr.total)} | ${cell((s.ci?.queue ?? 0) + (s.smoke?.queue ?? 0))} | ${flags} |`)
  }
  return `${lines.join('\n')}\n`
}

// A GET is tried at most 3 times. A 502, 503 or 504 answer, or a network failure (fetch throws a TypeError), waits
// 1 s, then 3 s, and is tried again. Any other thrown error (such as countedFetch's RateFloor) is rethrown at once,
// and any other answer is returned as it is. The wait is `sleep`, so tests take no real time.
const GET_RETRY_STATUS = new Set([502, 503, 504])
const GET_WAITS_MS = [1000, 3000]
const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function getWithRetry(url, init, { fetchImpl = fetch, sleep = realSleep } = {}) {
  for (let attempt = 0; ; attempt++) {
    const canRetry = attempt < GET_WAITS_MS.length
    let res
    try {
      res = await fetchImpl(url, init)
    } catch (err) {
      if (!canRetry || !(err instanceof TypeError)) throw err
      await sleep(GET_WAITS_MS[attempt])
      continue
    }
    if (res.ok || !canRetry || !GET_RETRY_STATUS.has(res.status)) return res
    await sleep(GET_WAITS_MS[attempt])
  }
}

// The GitHub REST client. Only read calls; the token is never printed. Errors carry the status and path.
export function githubApi({ token, repo, fetchImpl = fetch, sleep = realSleep }) {
  const base = `https://api.github.com/repos/${repo}`
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', authorization: `Bearer ${token}` }
  async function get(path) {
    const res = await getWithRetry(`${base}${path}`, { headers }, { fetchImpl, sleep })
    if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path.split('?')[0]}`)
    return res.json()
  }
  return {
    // Merged pull requests, newest merge first: the `count` newest, or every one merged since sinceMs.
    // Pages come in updated_at order, and a merge is never later than its last update. So paging stops
    // only when no PR still unseen can merge into the answer: the oldest update on the page is older
    // than the count-th newest merge found so far (count mode), or older than sinceMs (since mode).
    async recentMergedPulls({ count = 0, sinceMs = 0 }) {
      const out = []
      for (let page = 1; page <= 20; page++) {
        const list = await get(`/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`)
        if (list.length === 0) break
        for (const pr of list) if (pr.merged_at && Date.parse(pr.merged_at) >= sinceMs) out.push(pr)
        const oldestUpdate = Math.min(...list.map((pr) => Date.parse(pr.updated_at)))
        if (list.length < 100) break
        if (count) {
          const merges = out.map((pr) => Date.parse(pr.merged_at)).sort((a, b) => b - a)
          if (merges.length >= count && oldestUpdate < merges[count - 1]) break
        } else if (oldestUpdate < sinceMs) break
      }
      out.sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at))
      return count ? out.slice(0, count) : out
    },
    // `filter`: the jobs of the latest attempt, or of all attempts.
    async jobsForRun(runId, filter = 'latest') {
      return (await get(`/actions/runs/${runId}/jobs?per_page=100&filter=${filter}`)).jobs ?? []
    },
    async runsForSha(sha) {
      return (await get(`/actions/runs?head_sha=${sha}&per_page=100`)).workflow_runs ?? []
    },
    async deploymentsForSha(sha) {
      return get(`/deployments?sha=${sha}&per_page=100`)
    },
    async deploymentStatuses(id) {
      return get(`/deployments/${id}/statuses?per_page=100`)
    },
    // Every page of the commit's file list (100 per page; a merge can list more than 300 files). A renamed
    // file counts under both paths, as scripts/vercel-ignore.mjs does with --no-renames.
    async commitFiles(sha) {
      const names = []
      for (let page = 1; page <= 30; page++) {
        const files = (await get(`/commits/${sha}?per_page=100&page=${page}`)).files ?? []
        for (const f of files) names.push(f.filename, f.previous_filename)
        if (files.length < 100) break
      }
      return names.filter(Boolean)
    },
  }
}

export function parseArgs(argv) {
  const opts = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (!/^--(last|since|previous|out)$/.test(flag) || value === undefined) throw new Error(`bad option: ${flag}`)
    opts[flag.slice(2)] = value
  }
  return opts
}

// The pull requests one run measures, and its mode label.
async function pullsFor(opts, client, now) {
  if (opts.since !== undefined) {
    if (!/^[1-9]\d{0,2}d$/.test(opts.since)) throw new Error('--since needs a number of days, such as 7d')
    const days = Number(opts.since.slice(0, -1))
    return { mode: `since ${days}d`, pulls: await client.recentMergedPulls({ sinceMs: now - days * 86400000 }) }
  }
  const n = Number(opts.last ?? '50')
  if (!Number.isInteger(n) || n < 1 || n > 200) throw new Error('--last needs a whole number from 1 to 200')
  return { mode: `last ${n}`, pulls: await client.recentMergedPulls({ count: n }) }
}

// Plain words for the stages (the Telegram alert; the table keeps STAGE_LABEL).
const PLAIN_STAGE = { ci: 'CI checks', merge_wait: 'merge wait', vercel: 'deploy', smoke: 'smoke test', total: 'the total' }
const SPEED_DOC = 'docs/plans/speed.md#1-definitions'

// "3 min 38 s", or "47 s" under a minute.
export function secsText(s) {
  const m = Math.floor(s / 60)
  return m ? `${m} min ${s % 60} s` : `${s} s`
}
// "2026-11-24 14:10 UTC".
export const utcText = (iso) => `${new Date(Date.parse(iso)).toISOString().slice(0, 16).replace('T', ' ')} UTC`
// "CI checks and the total", "deploy".
export function plainList(names) {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
const pct = (value, limit) => Math.round((value / limit - 1) * 100)

// The manual run (--last): one message for the stages over their p90 limit, from the summary.
function manualAlert(summary, prs, runUrl, docsUrl) {
  const first = ['code', 'docs'].flatMap((kind) => STAT_STAGES.map((stage) => ({ kind, stage, st: summary[kind][stage] }))).find((x) => x.st?.over)
  if (!first) return null
  const over = ['code', 'docs'].flatMap((kind) => STAT_STAGES.filter((stage) => summary[kind][stage]?.over).map((stage) => PLAIN_STAGE[stage]))
  const since = minDate(prs.map((pr) => pr.merged_at))
  return alertData({
    headline: `Delivery is slower than its limit: ${plainList([...new Set(over)])}`,
    url: runUrl,
    numberLine: `1 in 10 merges took ${secsText(first.st.p90)} or more in ${PLAIN_STAGE[first.stage]}. The limit is ${secsText(first.st.limit)} (${pct(first.st.p90, first.st.limit)} % over), in the last ${prs.length} merges since ${utcText(since)}.`,
    causeLine: 'Likely cause: not known yet.',
    links: [{ label: 'What the stages mean', url: docsUrl }],
  })
}

// Writes speed.json and speed.md, and the markdown to the job summary when GitHub gives one. Returns the markdown.
function writeOutputs(doc, out, env) {
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'speed.json'), stableJson(doc))
  const md = renderMarkdown(doc)
  writeFileSync(join(out, 'speed.md'), md)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md)
  return md
}

// Runs one measurement. Returns { status: 'done', summary }.
export async function run(argv, env = {}, deps = {}) {
  const { now = Date.now(), log = console.log, notifyImpl = (data) => writeAlert(data, env) } = deps
  const opts = parseArgs(argv)
  const client = deps.api ?? githubApi({ token: env.GITHUB_TOKEN || '', repo: env.GITHUB_REPOSITORY || '' })
  const found = await pullsFor(opts, client, now)
  const prs = await measureAll(found.pulls, client)
  const previous = opts.previous ? JSON.parse(readFileSync(opts.previous, 'utf8')).summary : null
  const summary = addTrend(summarize(prs), previous)
  const md = writeOutputs({ mode: found.mode, limits: LIMITS, summary, prs }, opts.out ?? 'speed-metrics', env)
  // The table goes to the job log too, so the p90 numbers can be read without the artifact.
  log(md)
  const repoUrl = `${env.GITHUB_SERVER_URL || 'https://github.com'}/${env.GITHUB_REPOSITORY || ''}`
  const message = manualAlert(summary, prs, `${repoUrl}/actions/runs/${env.GITHUB_RUN_ID || ''}`, `${repoUrl}/blob/main/${SPEED_DOC}`)
  if (message) await notifyImpl(message)
  log(`speed: ${found.mode}, ${prs.length} merged pull requests, written to ${opts.out ?? 'speed-metrics'}`)
  return { status: 'done', summary }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2), process.env).then(
    () => process.exit(0),
    (err) => {
      console.error(`speed-metrics failed: ${err?.message || 'error'}`)
      process.exit(1)
    },
  )
}
