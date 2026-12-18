#!/usr/bin/env node
// Production messages for the owner-updates sender (notify.py, the owner-updates plugin at its pinned tag).
// The smoke workflow runs `node scripts/deploy-message.mjs live|failed <dir>` and then notify.py with the files it
// writes: <dir>/message.json, <dir>/use.md (live only) and <dir>/item. Reads git only: no network, no secrets.
// live: kind deploy, "Production is live". failed: kind incident, "Production smoke test failed".
// Env: DEPLOY_SHA, NOTIFY_RUN_URL. Repository and site from .claude/stack.json. Never fails: an error writes
// the fallback message (headline and title only).
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseScreens } from './screens-route.mjs'
import { shouldSkip } from './vercel-ignore.mjs'

export const LINE_MAX = 200
export const ALSO_MAX = 2
export const RANGE_MAX = 20
const clip = (text, n = 120) => Array.from(String(text)).slice(0, n).join('')
const safeUrl = (url) => (/^https:\/\/[^\s"<>]+$/.test(String(url || '')) ? String(url) : '')
const defaultGit = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 20 })

// Reads one merge's text. Returns { title, line, prUrl, pr } with '' for what is missing, or null when git fails.
// 1. the changelog entry the commit adds (H1 = title, first bullet = line, "Link:" = PR); 2. the first non-empty line
// of the commit body (the PR title on a GitHub merge commit); 3. the subject. Text read from git is only matched.
function readEntry(id, git) {
  const rows = git(['diff', '--no-renames', '--name-status', '--end-of-options', `${id}^1`, id, '--', 'docs/changelogs'])
  for (const row of rows.split('\n').filter(Boolean)) {
    const [status, path = ''] = row.split('\t')
    const name = /^docs\/changelogs\/([A-Za-z0-9][A-Za-z0-9_-]*)\.md$/.exec(path)?.[1]
    if (!status.startsWith('A') || !name || name === 'README') continue
    const body = git(['show', `${id}:${path}`])
    const pick = (re) => (re.exec(body)?.[1] || '').trim()
    return { title: pick(/^# (.+)$/m), line: pick(/^[-*] (.+)$/m), link: pick(/^Link: (\S+)\s*$/m) }
  }
  return { title: '', line: '', link: '' }
}

function describeCommit(id, git) {
  try {
    const entry = readEntry(id, git)
    const subject = git(['log', '-1', '--format=%s', '--end-of-options', id]).trim()
    // Only a merge commit's body is the PR title; a plain commit's body can hold just trailers, so it uses its subject.
    const isMerge = git(['log', '-1', '--format=%P', '--end-of-options', id]).trim().split(/\s+/).filter(Boolean).length >= 2
    const mergeBody = isMerge ? git(['log', '-1', '--format=%b', '--end-of-options', id]).split('\n').map((l) => l.trim()).find(Boolean) || '' : ''
    const prUrl = safeUrl(entry.link)
    const pr = prUrl.match(/\/pull\/(\d+)$/)?.[1] || subject.match(/^Merge pull request #(\d+)\b/)?.[1] || ''
    return { title: clip(entry.title || mergeBody || subject), line: entry.title ? clip(entry.line, LINE_MAX) : '', prUrl, pr }
  } catch {
    return null
  }
}

// Files a commit changed against its first parent, or null.
function changedFiles(id, git) {
  try {
    return git(['diff', '--no-renames', '--name-only', '--end-of-options', `${id}^1`, id]).split('\n').filter(Boolean)
  } catch {
    return null
  }
}

// What the deployment of `sha` shipped: { title, line, prUrl, pr, also: [{ title, pr }], more } or null for a bad id
// or a missing commit. Never throws. The range walks first-parent from the deployed commit and adds the earlier merges
// that had no deployment of their own (all their files are skipped by shouldSkip in scripts/vercel-ignore.mjs); a
// direct docs push is ignored; it stops at the first commit that deployed, or after RANGE_MAX commits.
export function deployedChanges(sha, { git = defaultGit } = {}) {
  const id = String(sha || '').trim()
  if (!/^[0-9a-f]{7,40}$/i.test(id)) return null
  const main = describeCommit(id, git)
  if (!main) return null
  const skipped = []
  try {
    const chain = git(['rev-list', '--first-parent', '--parents', '-n', String(RANGE_MAX), '--end-of-options', id]).split('\n').filter(Boolean)
    for (const row of chain.slice(1)) {
      const [commit, ...parents] = row.trim().split(/\s+/)
      const files = changedFiles(commit, git)
      if (!files || !shouldSkip({ VERCEL_ENV: 'production' }, files)) break
      if (parents.length < 2) continue
      const info = describeCommit(commit, git)
      if (info) skipped.push({ title: info.title, pr: info.pr })
    }
  } catch {
    // No history (a shallow checkout): the deployed commit alone is described.
  }
  return { ...main, also: skipped.slice(0, ALSO_MAX), more: Math.max(0, skipped.length - ALSO_MAX) }
}

// "Also in this deploy: <title> (PR n), <title> (PR n) and 3 more", or '' when nothing else shipped.
export function alsoLine(also = [], more = 0) {
  if (!also.length) return ''
  const items = also.map((a) => `${clip(a.title)}${a.pr ? ` (PR ${a.pr})` : ''}`)
  const list = more > 0 ? `${items.join(', ')} and ${more} more` : items.join(', ')
  return `Also in this deploy: ${list}`
}

// The picture path an entry names, or '' (pure). `text` is the entry's content.
// An entry counts when its line is `Screenshot: img/<its own name>.png`, or when it names a page with a valid
// `Screens: /<route>` line (#805 task 2): its picture is fetched from the pull request's CI run into
// docs/changelogs/img/ before the notice runs, and the sender checks it; a missing one sends text.
export function entryPicture(name, text) {
  const shot = (/^Screenshot: (.*)$/m.exec(text)?.[1] || '').trim()
  const screens = (/^Screens: (.*)$/m.exec(text)?.[1] || '').trim()
  const named = shot === `img/${name}.png` || (shot.startsWith('![') && shot.endsWith(`](img/${name}.png)`) && !/[\n]/.test(shot))
  if (named || (!shot && parseScreens(screens))) return `docs/changelogs/img/${name}.png`
  return ''
}

// The screenshot path of the changelog entries a commit adds, or ''. Reads the first parent's diff, so it works for
// a merge commit and a squash commit. The text read from git is only matched, never run or printed.
export function findScreenshot(sha, { git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 20 }) } = {}) {
  const id = String(sha || '').trim()
  if (!/^[0-9a-f]{7,40}$/i.test(id)) return ''
  try {
    const rows = git(['diff', '--no-renames', '--name-status', '--end-of-options', `${id}^1`, id, '--', 'docs/changelogs'])
    for (const row of rows.split('\n').filter(Boolean)) {
      const [status, path = ''] = row.split('\t')
      const name = /^docs\/changelogs\/([A-Za-z0-9][A-Za-z0-9_-]*)\.md$/.exec(path)?.[1]
      if (!status.startsWith('A') || !name || name === 'README') continue
      const picture = entryPicture(name, git(['show', `${id}:${path}`]))
      if (picture) return picture
    }
  } catch {
    // No parent, a shallow checkout or a missing commit: no photo, the text message still goes.
  }
  return ''
}

// The text of the changelog entry the commit adds (the file notify.py reads for "Try it"), or ''.
function entryText(id, git) {
  try {
    const rows = git(['diff', '--no-renames', '--name-status', '--end-of-options', `${id}^1`, id, '--', 'docs/changelogs'])
    for (const row of rows.split('\n').filter(Boolean)) {
      const [status, path = ''] = row.split('\t')
      const name = /^docs\/changelogs\/([A-Za-z0-9][A-Za-z0-9_-]*)\.md$/.exec(path)?.[1]
      if (status.startsWith('A') && name && name !== 'README') return git(['show', `${id}:${path}`])
    }
  } catch {
    // No history: no text, the message still goes.
  }
  return ''
}

// The message for one kind, as the plugin's message JSON, plus the use text and the item id. `cfg` is
// { repo, siteUrl } from .claude/stack.json. Throws on a bad sha; the CLI turns that into the fallback.
export function deployMessage(kind, { sha, runUrl = '' }, cfg, { git = defaultGit } = {}) {
  const id = String(sha || '').trim()
  if (!/^[0-9a-f]{7,40}$/i.test(id)) throw new Error('bad sha')
  const repo = `https://github.com/${cfg.repo}`
  const commit = { label: 'Commit', url: `${repo}/commit/${id}` }
  if (kind === 'failed') {
    const title = describeCommit(id, git)?.title || id.slice(0, 7)
    return {
      message: {
        kind: 'incident',
        headline: { text: 'Production smoke test failed', url: runUrl },
        title,
        facts: ['Production runs this commit, and its smoke test failed or did not run.'],
        needsYou: 'open the run and read the first failed step.',
        links: [{ label: 'Open production', url: cfg.siteUrl }, commit],
      },
      use: '',
      item: id.slice(0, 7),
    }
  }
  const info = deployedChanges(id, { git }) || { title: id.slice(0, 7), line: '', prUrl: '', pr: '', also: [], more: 0 }
  const prUrl = safeUrl(info.prUrl) || (info.pr ? `${repo}/pull/${info.pr}` : '')
  const facts = [info.line, alsoLine(info.also, info.more)].filter(Boolean)
  const picture = findScreenshot(id, { git })
  return {
    message: {
      kind: 'deploy',
      headline: { text: 'Production is live', url: cfg.siteUrl },
      title: clip(info.title),
      facts,
      checks: [{ name: 'Smoke test on production', ok: true }],
      links: [...(prUrl ? [{ label: 'Pull request', url: prUrl }] : []), commit, { label: 'Run', url: runUrl }],
      ...(picture ? { picture: { path: picture } } : {}),
    },
    use: entryText(id, git),
    item: info.pr || id.slice(0, 7),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [kind, dir] = process.argv.slice(2)
  const env = process.env
  try {
    const stack = JSON.parse(readFileSync('.claude/stack.json', 'utf8'))
    const cfg = { repo: stack.repo, siteUrl: stack.telegram.siteUrl }
    const out = deployMessage(kind, { sha: env.DEPLOY_SHA, runUrl: env.NOTIFY_RUN_URL || '' }, cfg)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'message.json'), JSON.stringify(out.message))
    writeFileSync(join(dir, 'use.md'), out.use)
    writeFileSync(join(dir, 'item'), out.item)
  } catch {
    // The fallback: the headline and the title only, so a bad read still sends one message. The url is https (the run,
    // else the site in stack.json) and the item is hex only, so notify.py accepts both.
    const sha = String(env.DEPLOY_SHA || '').replace(/[^0-9a-f]/gi, '').slice(0, 7) || 'production'
    const siteUrl = (() => {
      try {
        return JSON.parse(readFileSync('.claude/stack.json', 'utf8')).telegram.siteUrl
      } catch {
        return ''
      }
    })()
    const url = safeUrl(env.NOTIFY_RUN_URL) || siteUrl
    const headline = kind === 'failed'
      ? { kind: 'incident', headline: { text: 'Production smoke test failed', url } }
      : { kind: 'deploy', headline: { text: 'Production is live', url } }
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'message.json'), JSON.stringify({ ...headline, title: sha }))
    writeFileSync(join(dir, 'use.md'), '')
    writeFileSync(join(dir, 'item'), sha)
  }
}
