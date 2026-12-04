#!/usr/bin/env node
// Telegram notices (epic #241, tasks N1, N2, N4). Node 20, no dependencies.
//
// buildMessage(kind, data) returns { html, plain }. The shapes are the forms in
// .claude/reply-style-templates/telegram-message.md (plan #369, step 7):
//   Every kind starts with its emoji, the app name in bold and the headline.
//   live             production is live and the smoke test passed
//   failed           production smoke test failed (the only urgent one)
//   preview          a PR got the label try-preview: try it on the preview URL
//   owner            the repository owner added the label owner: needs you
//   cleanup          a PR got the label cleanup-pr (epic #255, task C3): review the cleanup PR
//   cleanup-started  the daily workflow opened a cleanup review issue
//   weekly-started   the weekly workflow opened a weekly review issue (epic #273, task #295)
//   speed            a stage is over its limit: the Alert shape (speed-metrics.mjs, tasks #310 and #446)
//   metrics          a metrics alert (errors, slow or capacity): the Alert shape, linked to /admin/metrics, task #338
//
// CLI (the workflows pass every value through environment variables, never inside the shell text):
//   NOTIFY_KIND, NOTIFY_SHA, NOTIFY_TITLE, NOTIFY_URL, NOTIFY_RUN_URL, NOTIFY_PREVIEW_URL,
//   Kinds live and failed: the title, the first bullet and the PR link come from the changelog entry the deployed merge
//   added. deployedChanges reads them from git, so the workflow passes only NOTIFY_SHA (issue #692).
//   (kind live only: the screenshot of the changelog entry the commit added is sent as a photo, issue #628)
//   NOTIFY_FAIL_ON_ERROR=1 (exit 1 when the send failed; default exit 0)
//   NOTIFY_DRY_RUN=1: prints the plain message and says it was not sent. No secrets, no fetch.
//   NOTIFY_HEADLINE, NOTIFY_NUMBER_LINE, NOTIFY_CAUSE_LINE, NOTIFY_ACTION_LINE (kind metrics),
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
// The app identity (issue #504) is read from the environment too, with defaults from DEFAULT_APP:
//   TELEGRAM_APP_NAME, TELEGRAM_APP_REPO_URL, TELEGRAM_APP_SITE_URL, TELEGRAM_APP_PREVIEW_URL
// Without both secrets it prints a skip line and exits 0. A network or API error prints the HTTP
// status only and also exits 0, so a notice can never fail a workflow. The token and the request
// URL are never printed.

import { execFileSync } from 'node:child_process'
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SCREENS_ROUTE } from './screens-route.mjs'
import { shouldSkip } from './vercel-ignore.mjs'

// The one place that names the app (issue #504). The channel is shared with other apps, so every
// message starts with the app name. Another repo sets TELEGRAM_APP_NAME and the three URLs; no template
// or message builder below types a name or an address.
export const DEFAULT_APP = {
  name: 'Thread Draft',
  repoUrl: 'https://github.com/Shaked/x-thread-draft-tool',
  siteUrl: 'https://x-thread-draft-tool.vercel.app',
  previewUrl: 'https://x-thread-draft-tool-preview.vercel.app',
}
export const PROD_URL = DEFAULT_APP.siteUrl
export const PREVIEW_URL = DEFAULT_APP.previewUrl
// Titles are cut before escaping, so a tag is never cut in half. Escaping can grow a title up to
// six times, so the longest message stays far under Telegram's 4096-character limit.
export const MAX_TITLE = 120

export const REPO_URL = DEFAULT_APP.repoUrl
export const MAX_APP_NAME = 40

// One emoji per kind, at the start of the headline (owner decision, issue #463). It sits outside the
// bold link so the link text stays clean. A section with nothing to say is never written: no
// "Nothing needed" line exists in any kind.
export const EMOJI = {
  live: '✅',
  failed: '🚨',
  preview: '👀',
  owner: '🙋',
  cleanup: '🧹',
  'cleanup-started': '🧹',
  'weekly-started': '🗓',
  speed: '🐢',
  metrics: '🚨',
}

// Escapes the three characters Telegram HTML needs, plus the double quote for attribute values.
export function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// Cut to n code points (Array.from keeps surrogate pairs whole).
export function clip(text, n = MAX_TITLE) {
  return Array.from(String(text)).slice(0, n).join('')
}

// A link is used only when it starts with https:// and holds no quote, angle bracket or whitespace.
// Anything else is dropped: the label stays as plain text.
export function safeUrl(url) {
  const s = String(url || '')
  return /^https:\/\/[^\s"<>]+$/.test(s) ? s : ''
}

// The app identity for one message: the defaults, then the environment. A name is cut to MAX_APP_NAME;
// an address that is not https:// is ignored.
export function appFromEnv(env = process.env) {
  // One line, no bold markers: a newline or * would break line 1 or the lint.
  const name = clip(String(env.TELEGRAM_APP_NAME || '').replace(/[\p{C}*]/gu, ' ').replace(/\s+/g, ' ').trim(), MAX_APP_NAME)
  return {
    name: name || DEFAULT_APP.name,
    repoUrl: safeUrl(env.TELEGRAM_APP_REPO_URL) || DEFAULT_APP.repoUrl,
    siteUrl: safeUrl(env.TELEGRAM_APP_SITE_URL) || DEFAULT_APP.siteUrl,
    previewUrl: safeUrl(env.TELEGRAM_APP_PREVIEW_URL) || DEFAULT_APP.previewUrl,
  }
}

function linkHtml(label, url) {
  const href = safeUrl(url)
  return href ? `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>` : escapeHtml(label)
}

function linkPlain(label, url) {
  const href = safeUrl(url)
  return href ? `${label}: ${href}` : label
}

// The first line of a PR body, when it starts with "Summary:": the text after that label, cut to
// MAX_TITLE. Any other first line gives ''. The body is written by the PR author, so it is only read here.
export function summaryLine(body) {
  const first = String(body || '').split(/\r?\n/, 1)[0].trim()
  return first.startsWith('Summary:') ? clip(first.slice('Summary:'.length).trim()) : ''
}

// A line of plain text: escaped for HTML, the same text for the plain version.
const text = (line) => ({ html: escapeHtml(line), plain: line })

// The commit line of production messages: the short id in code font, then the title.
const commitLine = (sha, title) =>
  sha ? { html: `<code>${escapeHtml(sha)}</code> ${escapeHtml(title)}`, plain: `${sha} ${title}` } : text(title)

// The shape of the template: line 1 is the kind's emoji, the app name in bold, " · " and the headline,
// which links to the main page. Then the body lines, then the other links on one line, separated by
// " · ". The headline's link is the first link of the message. Every kind goes through here, so none can
// leave out the app name.
function message(kind, app, [label, url], body, links = []) {
  if (!EMOJI[kind]) throw new Error(`no emoji for the kind ${kind}`)
  const html = [`${EMOJI[kind]} <b>${escapeHtml(app.name)}</b> · ${linkHtml(label, url)}`, ...body.map((line) => line.html)]
  const plain = [`${EMOJI[kind]} ${app.name} · ${linkPlain(label, url)}`, ...body.map((line) => line.plain)]
  if (links.length) {
    html.push(links.map(([name, href]) => linkHtml(name, href)).join(' · '))
    plain.push(links.map(([name, href]) => linkPlain(name, href)).join(' · '))
  }
  return { html: html.join('\n'), plain: plain.join('\n') }
}

// Alert shape (task M7, plan #439 section 6): the headline (what is over, in plain words) links to the gate
// issue or the run, then the number, the likely cause, and what is needed when someone must act. At most two links.
function alertMessage(data, app, kind = 'speed') {
  // The metrics kind links the app's own metrics page; the speed kind links its gate issue or run.
  const headline = clip(data.headline || (kind === 'metrics' ? 'Metrics alert' : 'Delivery is slower than its limit'))
  const url = kind === 'metrics' ? `${app.siteUrl}/admin/metrics` : data.url
  const body = [data.numberLine, data.causeLine, data.actionLine].filter(Boolean).map((line) => text(clip(line, 300)))
  return message(kind, app, [headline, url], body, (data.links || []).slice(0, 2))
}

// Production passed: the headline and "Open production" both link the site; the commit has its own link.
// Five lines at most: headline, commit and title, what shipped (first bullet of the changelog entry), "Also in this
// deploy" (only when earlier merges shipped with it), links (the PR first).
function liveMessage(data, title, sha, fullSha, app) {
  const prod = data.url || app.siteUrl
  const links = []
  const prUrl = safeUrl(data.prUrl) || (/^\d+$/.test(String(data.pr || '')) ? `${app.repoUrl}/pull/${data.pr}` : '')
  if (prUrl) links.push(['Pull request', prUrl])
  links.push(['Open production', prod])
  if (sha) links.push([`Commit ${sha}`, `${app.repoUrl}/commit/${fullSha}`])
  if (data.runUrl) links.push(['See the run', data.runUrl])
  const body = [commitLine(sha, title)]
  if (data.line) body.push(text(clip(data.line, LINE_MAX)))
  const also = alsoLine(data.also, data.more)
  if (also) body.push(text(also))
  return message('live', app, ['Production is live and tested', prod], body, links)
}

// Only a hex commit id is used, for the label, the code line and the commit link.
function commitIds(value) {
  const fullSha = /^[0-9a-f]{7,40}$/i.test(String(value || '').trim()) ? String(value).trim() : ''
  return { fullSha, sha: fullSha.slice(0, 7) }
}

// Needs you: the headline links the ask comment when there is one, and the line names the ask.
function ownerMessage(data, title, isPr, app) {
  const line = data.ask?.text ? `Needs you: ${clip(data.ask.text, 120)}` : 'Needs you: open it and answer or do what it asks.'
  return message('owner', app, [isPr ? 'A PR needs you' : 'An issue needs you', data.ask?.url || data.url], [text(title), text(line)])
}

// The kinds buildMessage builds. The golden test needs one fixture for each.
export const KINDS = Object.keys(EMOJI)

// Returns { html, plain } for a kind, or null for an unknown kind. The first link is the headline's,
// so Telegram's link preview is drawn from it.
export function buildMessage(kind, data = {}, app = appFromEnv()) {
  const title = clip(data.title || '(no title)')
  const { fullSha, sha } = commitIds(data.sha)
  const pr = String(data.url || '').match(/\/pull\/(\d+)$/)?.[1]
  const summary = summaryLine(data.body)
  switch (kind) {
    case 'live':
      return liveMessage(data, title, sha, fullSha, app)
    case 'failed':
      return message(
        'failed',
        app,
        ['Production smoke test failed', data.runUrl],
        [
          commitLine(sha, title),
          text('Production runs this commit, and its smoke test failed or did not run.'),
          text('Needs you: open the run and read the first failed step.'),
        ],
        [['Open production', app.siteUrl]],
      )
    case 'preview':
      return message(
        'preview',
        app,
        ['Try it on preview', data.previewUrl || app.previewUrl],
        [text(title), ...(summary ? [text(`What changed: ${summary}`)] : []), text('Needs you: try the change on preview.')],
        [[pr ? `PR #${pr} on GitHub` : 'PR on GitHub', data.url]],
      )
    case 'owner':
      return ownerMessage(data, title, Boolean(pr), app)
    case 'cleanup':
      return message(
        'cleanup',
        app,
        ['Cleanup review ready', data.url],
        [
          text(title),
          ...(summary ? [text(`What it removes: ${summary}`)] : []),
          text('Needs you: review the PR, then merge or close it. Agents never merge a cleanup PR.'),
        ],
      )
    case 'weekly-started':
      return message(
        'weekly-started',
        app,
        ['Weekly review started', data.url],
        [text(title), text('An agent checks the signals and opens up to three PRs; owner items get the label owner.')],
      )
    case 'cleanup-started':
      return message(
        'cleanup-started',
        app,
        ['Cleanup review started', data.url],
        [text(title), text('An agent reviews the commits since the last review and opens up to three PRs.')],
      )
    case 'speed':
    case 'metrics':
      return alertMessage(data, app, kind)
    default:
      return null
  }
}

// Reads the CLI values from the environment. Returns the message or null.
export function messageFromEnv(env = {}, { git } = {}) {
  return buildMessage(env.NOTIFY_KIND || '', {
    sha: env.NOTIFY_SHA,
    title: env.NOTIFY_TITLE,
    ...(['live', 'failed'].includes(env.NOTIFY_KIND) ? changesData(env.NOTIFY_SHA, env.NOTIFY_TITLE, git) : {}),
    url: env.NOTIFY_URL,
    runUrl: env.NOTIFY_RUN_URL,
    previewUrl: env.NOTIFY_PREVIEW_URL,
    headline: env.NOTIFY_HEADLINE,
    numberLine: env.NOTIFY_NUMBER_LINE,
    causeLine: env.NOTIFY_CAUSE_LINE,
    actionLine: env.NOTIFY_ACTION_LINE,
  }, appFromEnv(env))
}


// ---- What shipped (issue #692) ----
// The text of "Production is live and tested" comes from the changelog entry the deployed merge added, not from the
// merge commit's subject ("Merge pull request ... from ...").
export const LINE_MAX = 200
export const ALSO_MAX = 2
export const RANGE_MAX = 20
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

// The data fields for the production messages: what git says, with NOTIFY_TITLE as the fallback.
function changesData(sha, fallbackTitle, git) {
  const c = deployedChanges(sha, git ? { git } : undefined)
  return c ? { title: c.title || fallbackTitle, line: c.line, prUrl: c.prUrl, pr: c.pr, also: c.also, more: c.more } : {}
}


// ---- Photo for "Production is live and tested" (issue #628) ----
// Telegram's limit for a photo caption, counted in visible characters (after the HTML is parsed).
export const CAPTION_MAX = 1024
export const PHOTO_TIMEOUT_MS = 15000
export const PHOTO_MAX = 200 * 1024 // the changelog screenshot rule (#603)
const PHOTO_PATH = /^docs\/changelogs\/img\/[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*\.png$/
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]

// Cuts Telegram HTML to `max` visible characters (code points, as Array.from counts them; Telegram counts UTF-16
// units, so an astral emoji can count twice there, which the sendMessage fallback covers; real captions are ~200 characters) without breaking a tag or an entity, and closes the tags that
// are still open. Only the tags the messages use appear (b, a, code). Adds an ellipsis when it cut.
export function cutCaption(html, max = CAPTION_MAX) {
  const parts = String(html).match(/<[^>]*>|&[a-z]+;|[^<&]+|&/g) || []
  if (visibleLength(parts) <= max) return String(html)
  let out = ''
  let used = 0
  const open = []
  for (const part of parts) {
    if (part.startsWith('<')) {
      const name = /^<\/?([a-z]+)/i.exec(part)?.[1]
      if (part.startsWith('</')) open.pop()
      else if (name) open.push(name)
      out += part
      continue
    }
    const chars = part.startsWith('&') && part.length > 1 ? [part] : Array.from(part)
    for (const ch of chars) {
      if (used >= max - 1) {
        return `${out}…${open.reverse().map((n) => `</${n}>`).join('')}`
      }
      out += ch
      used += 1
    }
  }
  return out
}

function visibleLength(parts) {
  return parts.reduce((n, part) => (part.startsWith('<') ? n : n + (part.startsWith('&') && part.length > 1 ? 1 : Array.from(part).length)), 0)
}

// Checks a screenshot path and returns { bytes } or null. The path must be docs/changelogs/img/<name>.png (no
// "..", no other folder or extension), a regular file that is not a symlink, resolved inside `root`, at most
// 200 KB, and a PNG. Never throws.
export function readPhoto(rel, root = process.cwd()) {
  try {
    // Defence in depth, each layer on purpose: the path pattern, the no-".." check, no symlink (O_NOFOLLOW and the
    // realpath check), a regular file, a size limit and the PNG signature. Any one of them alone rejects the attacks.
    if (typeof rel !== 'string' || !PHOTO_PATH.test(rel) || rel.includes('..')) return null
    const abs = join(root, rel)
    // Open once without following a link, then check and read the same open file: no gap for a swap between them.
    const fd = openSync(abs, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) // O_NONBLOCK: a FIFO must not block the open
    let bytes
    try {
      const st = fstatSync(fd)
      if (!st.isFile() || st.size === 0 || st.size > PHOTO_MAX) return null
      bytes = Buffer.alloc(st.size)
      if (readSync(fd, bytes, 0, st.size, 0) !== st.size) return null
    } finally {
      closeSync(fd)
    }
    if (!PNG_MAGIC.every((b, i) => bytes[i] === b)) return null
    // A symlinked folder on the way would resolve elsewhere: the path must still resolve inside the checkout.
    if (realpathSync(abs) !== join(realpathSync(root), rel)) return null
    return { bytes }
  } catch {
    return null
  }
}

// The screenshot path of the changelog entries a commit adds, or ''. Reads the first parent's diff, so it works for
// a merge commit and a squash commit. An entry counts when its line is `Screenshot: img/<its own name>.png`, or when it
// names a page with a valid `Screens: /<route>` line (#805 task 2): its picture is fetched from the pull request's CI run
// into docs/changelogs/img/ before the notice runs, and readPhoto checks it; a missing one sends text.
// The text read from git is only matched, never run or printed.
// The picture path an entry names, or '' (pure). `text` is the entry's content.
export function entryPicture(name, text) {
  const shot = (/^Screenshot: (.*)$/m.exec(text)?.[1] || '').trim()
  const screens = (/^Screens: (.*)$/m.exec(text)?.[1] || '').trim()
  const named = shot === `img/${name}.png` || (shot.startsWith('![') && shot.endsWith(`](img/${name}.png)`) && !/[\n]/.test(shot))
  if (named || (!shot && SCREENS_ROUTE.test(screens))) return `docs/changelogs/img/${name}.png`
  return ''
}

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

// True when a 400 answer says Telegram could not parse the HTML. Reads the body once; never throws.
async function isParseError(res) {
  try {
    const body = await res.json()
    return /parse/i.test(String(body?.description || ''))
  } catch {
    return false
  }
}

// Sends the screenshot with the message text as its caption. Returns true when Telegram accepted it. Any problem
// (file rejected, API error, network error) logs a short line without the token and returns false, so the caller
// sends the text message instead.
async function sendPhoto({ token, chatId, html, plain, photo, root, fetchImpl, log }) {
  const file = readPhoto(photo, root)
  if (!file) {
    log('notify: photo rejected, sending text')
    return false
  }
  try {
    const form = new FormData()
    form.set('chat_id', String(chatId))
    form.set('caption', html ? cutCaption(html) : clip(plain, CAPTION_MAX))
    if (html) form.set('parse_mode', 'HTML')
    form.set('photo', new Blob([file.bytes], { type: 'image/png' }), 'screenshot.png')
    // A timeout is an error like any other: the text message goes next.
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS) })
    if (res.ok) {
      log('notify sent (photo)')
      return true
    }
    log(`notify: photo failed: HTTP ${res.status}, sending text`)
  } catch (err) {
    log(`notify: photo failed: ${err?.name || 'error'}, sending text`)
  }
  return false
}

// Sends one message: HTML first. If Telegram rejects the HTML (a parse error), sends the plain text
// once more, and never a third time. Returns 'skipped', 'sent' or 'failed'; never throws.
// `fetchImpl` and `log` are parameters so the tests can use fakes.
// With dryRun (NOTIFY_DRY_RUN=1) it prints the plain text and returns 'dry-run' before any secret check or fetch.
export async function notify({ token = '', chatId = '', html = '', plain = '', photo = '', root = process.cwd(), fetchImpl = fetch, log = console.log, dryRun = false }) {
  if (dryRun) {
    if (plain) log(plain)
    log('notify dry run: not sent')
    return 'dry-run'
  }
  if (!token || !chatId) {
    log('notify skipped: no Telegram secrets')
    return 'skipped'
  }
  if (!html && !plain) {
    log('notify skipped: no text')
    return 'skipped'
  }
  if (photo && (await sendPhoto({ token, chatId, html, plain, photo, root, fetchImpl, log }))) return 'sent'
  return sendText({ token, chatId, html, plain, fetchImpl, log })
}

async function sendText({ token, chatId, html, plain, fetchImpl, log }) {
  const send = (fields) =>
    fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, disable_web_page_preview: false, ...fields }),
    })
  try {
    let res = await send(html ? { text: html, parse_mode: 'HTML' } : { text: plain })
    if (res.status === 400 && html && plain && (await isParseError(res))) {
      log('notify: HTML rejected, sending plain text')
      res = await send({ text: plain })
    }
    if (!res.ok) {
      log(`notify failed: HTTP ${res.status}`)
      return 'failed'
    }
    log('notify sent')
    return 'sent'
  } catch (err) {
    // Print the error name only: a fetch error message can contain the request URL, which holds the token.
    log(`notify failed: ${err?.name || 'error'}`)
    return 'failed'
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const message = messageFromEnv(process.env)
  const sending = message
    ? notify({
        token: process.env.TELEGRAM_BOT_TOKEN || '',
        chatId: process.env.TELEGRAM_CHAT_ID || '',
        // Only the "Production is live and tested" kind gets a photo, and only when the commit added an entry with one.
        photo: process.env.NOTIFY_KIND === 'live' && process.env.NOTIFY_DRY_RUN !== '1' ? findScreenshot(process.env.NOTIFY_SHA) : '',
        dryRun: process.env.NOTIFY_DRY_RUN === '1',
        ...message,
      })
    : Promise.resolve(console.log('notify skipped: unknown kind'))
  // Default: always exit 0, so a notice can never fail a workflow. NOTIFY_FAIL_ON_ERROR=1 (the metrics alerts job)
  // exits 1 when the send failed, so a lost alert makes the run red.
  let code = 0
  sending
    .then((result) => {
      if (process.env.NOTIFY_FAIL_ON_ERROR === '1' && result === 'failed') code = 1
    })
    .catch((err) => console.log(`notify failed: ${err?.name || 'error'}`))
    .finally(() => process.exit(code))
}
