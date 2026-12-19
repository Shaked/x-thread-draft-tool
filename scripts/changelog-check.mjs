#!/usr/bin/env node
// Changelog check (plan #369, steps 1 and 2). A pull request may add entries under docs/changelogs/. It may change an
// existing entry only in a batch under docs/changelog-rewrites/ that passes `changelog-rewrite.mjs --check` in the same
// pull request, and it may not delete one. Each added entry must pass the changelog lint (scripts/changelog-lint.mjs).
// No network.
//
// A visible change (src/, server/mcp/*.js tool text, server/mcp/ui/, server/share/, the files in SERVER_TEXT) needs a picture line in each added entry
// (#603, #805). A change to a page cannot say "not needed"; its entry names the page with `Screens: /<route>`.
// Usage: BASE_SHA=<base commit> node scripts/changelog-check.mjs   (run from the repository root)
// Exits 1 when a finding is printed. Each finding prints `<path>: <message>`.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { lint } from './changelog-lint.mjs'
import { parseScreens } from './screens-route.mjs'
import { BATCH_DIR, checkBatch, originalFromGit } from './changelog-rewrite.mjs'

const DIR = 'docs/changelogs/'

/** Pure: the batch files a pull request adds or changes, from `git diff --name-status` lines. */
export function changedBatches(nameStatus) {
  return nameStatus
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))
    .filter(([status, ...paths]) => !status.startsWith('D') && paths.at(-1)?.startsWith(BATCH_DIR) && paths.at(-1).endsWith('.json'))
    .map((parts) => parts.at(-1))
}

/**
 * Pure: findings for the `git diff --name-status` lines of a pull request. `readText(path)` gives the text of a file.
 * `covered` is the set of existing entries that a passing batch rewrites. README.md and files outside DIR are skipped.
 */
export function checkChanges(nameStatus, readText, { covered = new Set() } = {}) {
  const findings = []
  for (const line of nameStatus.split('\n').filter(Boolean)) {
    const [status, ...paths] = line.split('\t')
    const path = paths.at(-1) || ''
    if (!path.startsWith(DIR) || !path.endsWith('.md') || path === `${DIR}README.md`) continue
    if (!status.startsWith('A')) {
      const rewritten = status.startsWith('M') && covered.has(path)
      if (!rewritten) findings.push(`${path}: an existing entry may not change or be deleted (git status ${status})`)
      continue
    }
    for (const f of lint(readText(path))) {
      findings.push(`${path} line ${f.line}: ${f.rule}: ${f.message}`)
    }
  }
  return findings
}

const SHOT_DIRS = ['src/', 'server/mcp/ui/']
const MCP_TEXT = /^server\/mcp\/(?:render\/)?[^/]+\.js$/ // tool and prompt text that AI clients see (#622); server/mcp/render/ too (#805)
// Entries that predate the MCP rule and lack the line. Existing entries may not be edited, so these are skipped (#622).
const SHOT_EXEMPT = new Set(['docs/changelogs/20261127-200000-image-tool-wording.md'])
const SHOT_DIR = 'docs/changelogs/img/'
const SHOT_MAX = 200000 // at most 200,000 bytes: the owner-updates notice's pictureBytes, so a larger picture is never sent

// Pages a person opens (#805). A change here cannot say "not needed": the entry names its page with `Screens: /<route>`.
// server/share/ is the public share page (full HTML); server/oauth/ builds the consent page a person opens (#805);
// src/ui/ and src/styles/ change every page.
const PAGE_DIRS = ['src/pages/', 'src/components/', 'src/ui/', 'src/styles/', 'server/mcp/ui/', 'server/share/', 'server/oauth/']
// Server files whose text a person reads in the app (#805): an error string reaches the page through src/utils/api.js as data.error.
// An entry ending in "/" matches every file under that folder; any other entry matches that one file.
const SERVER_TEXT = [
  'server/tokens.js',
  'server/remote-image.js',
  'server/suspension.js',
  'server/image-safety.js',
  'server/locked-drafts.js',
  'server/data-keys.js',
  'server/session.js',
  'server/sealed-writes.js',
  'server/http.js',
  'server/view-as-redact.js',
  'server/data-crypto.js',
  'server/admin/',
  'server/routes/'
]
const isServerText = (path) => SERVER_TEXT.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry))
export const isVisible = (path) => SHOT_DIRS.some((dir) => path.startsWith(dir)) || PAGE_DIRS.some((dir) => path.startsWith(dir)) || MCP_TEXT.test(path) || isServerText(path)
export const isPage = (path) => PAGE_DIRS.some((dir) => path.startsWith(dir))

/**
 * Pure: screenshot findings (#603, #805). A pull request that changes a visible file (src/, server/mcp/*.js, server/mcp/ui/,
 * server/share/, the files in SERVER_TEXT) must give each added entry one of: a `Screenshot:` line that is `img/<same name>.png` (plain, or as a markdown
 * image) with a PNG of at most 200,000 bytes; `Screens: /<route>` (the picture is taken by CI, #805 task 2); or `Screenshot: not needed,
 * <reason>`, which is refused when the pull request changes a page. `sizeOf(path)` gives the bytes of a file, or null when it is missing.
 */
export function checkScreenshots(nameStatus, readText, sizeOf) {
  const rows = nameStatus.split('\n').filter(Boolean).map((line) => line.split('\t'))
  const changed = rows.map((parts) => parts.at(-1))
  if (!changed.some(isVisible)) return []
  const pageChange = changed.some(isPage)
  return rows.flatMap(([status, ...paths]) => {
    const path = paths.at(-1)
    const added = status.startsWith('A') && path.startsWith(DIR) && path.endsWith('.md') && path !== `${DIR}README.md` && !SHOT_EXEMPT.has(path)
    return added ? entryScreenshotFindings(path, readText(path) || '', pageChange, sizeOf) : []
  })
}

// Findings for one added entry. `text` is its content; `pageChange` says the pull request changes a page.
function entryScreenshotFindings(path, text, pageChange, sizeOf) {
  const name = path.slice(DIR.length, -3)
  const shot = (/^Screenshot: (.*)$/m.exec(text)?.[1] || '').trim()
  const screens = (/^Screens: (.*)$/m.exec(text)?.[1] || '').trim()
  if (!shot && screens) return parseScreens(screens) ? [] : [`${path}: the "Screens:" line names a page by its path, such as /settings/privacy`]
  if (/^not needed\b/.test(shot)) {
    if (!/^not needed, \S/.test(shot)) return [`${path}: "Screenshot: not needed" needs a reason after the comma`]
    return pageChange ? [`${path}: "Screenshot: not needed" is refused when a page changes: name the page with "Screens: /<route>"`] : []
  }
  if (!shot) return [`${path}: a visible change needs a "Screenshot:" line: img/${name}.png, "Screens: /<route>" for a page, or "Screenshot: not needed, <reason>"`]
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const link = new RegExp(`^(!\\[[^\\]]*\\]\\(img/${esc}\\.png\\)|img/${esc}\\.png)$`)
  if (!link.test(shot)) return [`${path}: the Screenshot line must link img/${name}.png`]
  const png = `${SHOT_DIR}${name}.png`
  const size = sizeOf(png)
  if (size === null) return [`${png}: the screenshot is missing`]
  return size > SHOT_MAX ? [`${png}: the screenshot is ${size} bytes, over 200,000 bytes`] : []
}

/** The findings of each batch a pull request changes, and the entries those batches rewrite. */
export function checkBatches(batchFiles, readBatch, readText, readOriginal) {
  const findings = []
  const covered = new Set()
  for (const path of batchFiles) {
    let batch
    try {
      batch = JSON.parse(readBatch(path))
    } catch (error) {
      findings.push(`${path}: not valid JSON (${error.message})`)
      continue
    }
    const result = checkBatch(batch, readText, readOriginal)
    if (!result.ok) {
      for (const finding of result.findings) findings.push(`${path}: ${finding}`)
      continue
    }
    for (const entry of batch) covered.add(entry.file)
  }
  return { findings, covered }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.env.BASE_SHA || ''
  if (!/^[0-9a-f]{7,40}$/.test(base)) {
    console.log('changelog-check: BASE_SHA must be a commit id')
    process.exit(1)
  }
  const nameStatus = execFileSync('git', ['diff', '--no-renames', '--name-status', `${base}...HEAD`], { encoding: 'utf8' })
  const readText = (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null // slop-ok: a missing entry is a finding in its batch, not a crash
    }
  }
  const sizeOf = (path) => (existsSync(path) ? statSync(path).size : null)
  const batches = checkBatches(changedBatches(nameStatus), (path) => readFileSync(path, 'utf8'), readText, (file) => originalFromGit(file, base))
  const findings = [
    ...batches.findings,
    ...checkChanges(nameStatus, readText, { covered: batches.covered }),
    ...checkScreenshots(nameStatus, readText, sizeOf)
  ]
  for (const finding of findings) console.log(finding)
  console.log(findings.length ? `changelog-check: ${findings.length} finding(s)` : 'changelog-check: OK')
  if (findings.length) process.exit(1)
}
