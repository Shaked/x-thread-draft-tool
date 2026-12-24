#!/usr/bin/env node
// Test time budget: runs the whole vitest suite, then fails when one test file takes longer
// than FILE_LIMIT_MS or the run takes longer than TOTAL_LIMIT_MS. A file's time includes its
// beforeAll/afterAll hooks, and the run uses a fixed number of workers so CI and local runs compare. Prints the five slowest files.
// The limits can be lowered for a check, for example: TEST_BUDGET_FILE_MS=100 npm run test:budget

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Falls back to the working directory when the module runs under a non-file URL (jsdom in unit tests).
const ROOT = (() => {
  try {
    return fileURLToPath(new URL('..', import.meta.url))
  } catch {
    return process.cwd()
  }
})()
export const FILE_LIMIT_MS = Number(process.env.TEST_BUDGET_FILE_MS ?? 5000)
export const TOTAL_LIMIT_MS = Number(process.env.TEST_BUDGET_TOTAL_MS ?? 70000) // CI runner speed varies 46-62 s for the same green suite (#144 57.5 s, #145 62.3 s, #147 61.0 s, re-runs ~46 s); 70 s = worst + ~12%. Per-file limits are the real guard. Opus 2026-11-18, revises O11.
// With --shard=n/m (speed plan task S2, #312) the run covers part of the suite, so its total limit is lower.
// The suite runs in 6 shards (docs/operations/shard-timings.md; 4 since #634, because 3 shards took 32-54 s on the same suite, 5 of 90 shard jobs over 52 s, because runner speed varies 1.8x); the limit is unchanged.
// Shard 1 ran 29.6-44.3 s on main and up to 46.8 s on a PR branch (the same files got slower on some runners).
// 52 s = worst seen (46.8 s) + ~12%, the same rule as TOTAL_LIMIT_MS. Revises the 45 s limit (Opus ruling, PR #433).
export const SHARD_TOTAL_LIMIT_MS = Number(process.env.TEST_BUDGET_SHARD_TOTAL_MS ?? 52000)
// Per-file exceptions. Keep this list short and say why next to each entry.
export const FILE_LIMIT_OVERRIDES = {
  'tests/api/migrate.test.js': 7000, // boots a fresh PGlite and replays every migration; O11 decided by Opus 2026-11-13, revises D-8
  'tests/api/oauth-migration.test.js': 7000 // boots a fresh PGlite and replays every migration; O11 decided by Opus 2026-11-13, revises D-8
}
const WORKERS = Number(process.env.TEST_BUDGET_WORKERS ?? 3)
const SLOWEST_SHOWN = 5

/** Per-file durations in whole milliseconds, slowest first, from the rows of test-budget-reporter.mjs. */
export function fileDurations(rows, root = ROOT) {
  return rows
    .map(({ file, ms, workerMs }) => ({ file: relative(root, file), ms: Math.round(ms), workerMs: workerMs === undefined ? undefined : Math.round(workerMs) }))
    .sort((a, b) => b.ms - a.ms)
}

/** Lists every budget violation; empty when the run is within budget. */
export function violations(durations, totalMs, totalLimit = TOTAL_LIMIT_MS) {
  const problems = []
  for (const { file, ms } of durations) {
    const limit = FILE_LIMIT_OVERRIDES[file] ?? FILE_LIMIT_MS
    if (ms > limit) problems.push(`${file} took ${ms} ms (limit ${limit} ms)`)
  }
  if (totalMs > totalLimit) {
    // Name the slowest files so the red log says what to fix first (#490).
    const slowest = durations.slice(0, 3).map(({ file, ms }) => `${file} ${ms} ms`).join(', ')
    problems.push(`total ${Math.round(totalMs)} ms (limit ${totalLimit} ms)${slowest ? `; slowest: ${slowest}` : ''}`)
  }
  return problems
}

/** Returns "n/m" for a `--shard=n/m` argument, or null when there is none. Throws on a bad value. */
export function parseShard(args) {
  const arg = args.find((a) => a.startsWith('--shard'))
  if (arg === undefined) return null
  const match = /^--shard=(\d+)\/(\d+)$/.exec(arg)
  if (!match || Number(match[1]) < 1 || Number(match[1]) > Number(match[2])) {
    throw new Error(`test-budget: bad ${arg} (use --shard=1/2, --shard=2/2, ...)`)
  }
  return `${match[1]}/${match[2]}`
}

function main() {
  const shard = parseShard(process.argv.slice(2))
  const totalLimit = shard === null ? TOTAL_LIMIT_MS : SHARD_TOTAL_LIMIT_MS
  const dir = mkdtempSync(join(tmpdir(), 'xt-test-budget-'))
  const reportPath = join(dir, 'vitest.json')
  const started = performance.now()
  const run = spawnSync(
    process.execPath,
    [
      join(ROOT, 'node_modules/vitest/vitest.mjs'),
      'run',
      '--reporter=default',
      `--reporter=${join(ROOT, 'scripts/test-budget-reporter.mjs')}`,
      `--maxWorkers=${WORKERS}`,
      ...(shard === null ? [] : [`--shard=${shard}`])
    ],
    { cwd: ROOT, stdio: 'inherit', env: { ...process.env, TEST_BUDGET_OUT: reportPath } }
  )
  const totalMs = performance.now() - started

  let rows
  try {
    rows = JSON.parse(readFileSync(reportPath, 'utf8'))
  } catch {
    process.exit(run.status || 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  const durations = fileDurations(rows)
  console.log(`\ntest-budget: total ${Math.round(totalMs)} ms over ${durations.length} files`)
  console.log(`test-budget: workers ${WORKERS} (cpus ${availableParallelism()})${shard === null ? '' : `, shard ${shard}`}`)
  // One line per file with its worker time, so scripts/ci-shard-timings.mjs can rebuild the shard table from CI logs (#634).
  for (const { file, ms, workerMs } of [...durations].sort((a, b) => (a.file < b.file ? -1 : 1))) {
    console.log(`test-budget-file: ${workerMs ?? ms} ${file}`)
  }
  console.log(`test-budget: ${SLOWEST_SHOWN} slowest files:`)
  for (const { file, ms } of durations.slice(0, SLOWEST_SHOWN)) {
    console.log(`  ${String(ms).padStart(6)} ms  ${file}`)
  }

  const problems = violations(durations, totalMs, totalLimit)
  for (const problem of problems) console.error(`test-budget: over budget: ${problem}`)
  if (run.status !== 0) process.exit(run.status ?? 1)
  if (problems.length > 0) process.exit(1)
  console.log('test-budget: within budget')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
