// Markdown text for AI apps that show no views (#293, Task 19): a table of drafts, an export in a fence, a share link.
// User text never goes in as raw markdown (GitHub-style clients auto-link a bare https://...): it goes in a fence, or
// (a draft title in a table cell) escaped. An auto-link inside a title can remain: the link text is the user's own, and
// a client may link it anyway.
import { stripForbidden } from '../language.js'
import { blobOrigin } from '../ui/origin.js'
import { isTweetUrl } from '../../tweet-url.js'
import { lockedRow } from '../locked-text.js'

/** The most characters of one markdown block. */
export const MARKDOWN_LIMIT = 8000
// Also ':' and '.', so a bare https://... or www.... in a title is not an auto-link.
const SPECIAL = /[\\`*_[\]()#+\-!<>|:.]/g

/** A backtick run longer than any run in `text` (at least 3), so the text cannot close the fence. */
export function fenceFor(text) {
  const longest = Math.max(0, ...(String(text).match(/`+/g) || []).map((run) => run.length))
  return '`'.repeat(Math.max(3, longest + 1))
}

/** `text` in a fenced block (the text is left byte for byte as it is). */
export function fenced(text, lang = 'text') {
  const fence = fenceFor(text)
  return `${fence}${lang}\n${text}\n${fence}`
}

/** A title as one safe table cell: forbidden characters out, one line, every markdown mark escaped with a backslash. */
export function escapeCell(title) {
  const one = stripForbidden(String(title ?? '')).replace(/\s+/g, ' ').trim() || 'Untitled draft'
  return one.replace(SPECIAL, '\\$&')
}

const SIGNED_PATH = /^\/api\/images\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+\?exp=\d{1,12}&sig=[0-9a-f]{64}$/

/** A post image's link, only for our Blob origin or a signed link of this app (appOrigin, #387); any other image is the plain word "image". */
export function imageLink(url, origin = blobOrigin(), appOrigin = null) {
  if (typeof url !== 'string' || !/^\S+$/.test(url)) return 'image'
  if (origin && url.startsWith(`${origin}/`)) return url
  if (typeof appOrigin === 'string' && /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(appOrigin) && url.startsWith(appOrigin) && SIGNED_PATH.test(url.slice(appOrigin.length))) return url
  return 'image'
}

/** A quoted tweet's link, only when it is a status url of x.com or twitter.com. */
export function tweetLink(url) {
  return isTweetUrl(url) ? url : null
}

/**
 * The open marks of a list row after its state (docs/plans/draft-marks.md Task 8), in English and Hebrew, so every client reads it in the
 * table: " · 3 marks to fix (3 סימונים לתיקון)", " · 1 mark to fix (סימון אחד לתיקון)". Nothing for 0 or no count (the marks flag is off).
 */
function markCountText(count) {
  if (!Number.isInteger(count) || count < 1) return ''
  return count === 1 ? ' · 1 mark to fix (סימון אחד לתיקון)' : ` · ${count} marks to fix (${count} סימונים לתיקון)`
}

/** The drafts as a table (summaries or full drafts), with the editor link of each, then `more` (a sentence) unless the table was cut. */
export function draftsTable(drafts, origin, more = '') {
  if (!Array.isArray(drafts) || drafts.length === 0) return 'No drafts.'
  const rows = drafts.map((d) => {
    const posts = d.post_count ?? (Array.isArray(d.posts) ? d.posts.length : 0)
    const state = `${d.is_published ? 'published' : 'draft'}${markCountText(d.mark_count)}`
    const link = typeof d.id === 'string' && /^[0-9a-f-]+$/i.test(d.id) ? `${origin}/draft/${d.id}` : ''
    // A locked draft has no title for the server to show (#397).
    const title = d.locked === true ? lockedRow(posts) : escapeCell(d.title)
    return `| ${title} | ${posts} | ${state} | ${String(d.updated_at ?? '').slice(0, 10)} | ${link} |`
  })
  const lines = ['| Title | Posts | State | Updated | Editor |', '| --- | --- | --- | --- | --- |', ...rows]
  const table = capBlock(lines, drafts.length, `${origin}/`)
  return more && table === lines.join('\n') ? `${table}\n\n${more}` : table
}

/** Table lines under the limit; a longer table ends with "... n more drafts: <editor url>". */
function capBlock(lines, total, editor) {
  const out = []
  let size = 0
  for (const line of lines) {
    if (size + line.length + 1 > MARKDOWN_LIMIT - 120) break
    out.push(line)
    size += line.length + 1
  }
  const shown = out.length - 2
  return shown >= total ? out.join('\n') : `${out.join('\n')}\n\n... ${total - shown} more drafts: ${editor}`
}

/** An export (json, text or formatted) as one fenced block of at most MARKDOWN_LIMIT characters; a cut one ends with "...". */
export function exportBlock(text, format) {
  const chars = Array.from(String(text ?? ''))
  const lang = format === 'json' ? 'json' : 'text'
  const render = (n) => fenced(n < chars.length ? `${chars.slice(0, n).join('')}\n...` : chars.join(''), lang)
  if (render(chars.length).length <= MARKDOWN_LIMIT) return render(chars.length)
  let low = 0
  let high = chars.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (render(mid).length <= MARKDOWN_LIMIT) low = mid
    else high = mid - 1
  }
  return render(low)
}

/** A share link and when it stops working. */
export function shareLine({ preview_url: preview, markdown_url: markdown, expires_at: expires, one_time: oneTime }) {
  const when = expires ? `expires ${expires}` : 'no expiry'
  return [`Share link (${oneTime ? 'works once, ' : ''}${when}):`, `- Preview: ${preview}`, `- Markdown: ${markdown}`].join('\n')
}
