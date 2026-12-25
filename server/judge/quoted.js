// The words of a post that a draft quotes from X, for Jev, which reads only text (docs/plans/rule-check-judges.md Task 5).
// X's oEmbed address is public and needs no key: https://docs.x.com/x-for-websites/oembed-api. Only the address of a public post goes to
// X. Anything but a clean answer in time means no text: the quoted post is then only named, as before. Never log a post or an address.
import { isQuotedPost } from '../tweet-url.js'

const ENDPOINT = 'https://publish.x.com/oembed'
const TIMEOUT_MS = 2500
const MAX_QUOTED = 8
const MAX_CHARS = 1500
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…' }

const decoded = (text) => text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (all, name) => {
  if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? all
  const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
})

/** The words of the post in oEmbed's html: its first paragraph, with line breaks kept and tags dropped. Null when there is none. */
export function wordsOf(html) {
  const found = typeof html === 'string' ? /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(html) : null
  if (!found) return null
  const text = decoded(found[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).trim()
  return text === '' ? null : text.slice(0, MAX_CHARS).toWellFormed()
}

async function quotedText(url, signal) {
  try {
    // A redirect is an error: the answer has to come from X's own address.
    const response = await fetch(`${ENDPOINT}?${new URLSearchParams({ url: url.split(/[?#]/)[0], omit_script: '1', dnt: 'true' })}`, { redirect: 'error', signal })
    return response.ok ? wordsOf((await response.json())?.html) : null
  } catch {
    return null
  }
}

/** The posts, each with `quotedText` when it quotes a post of X whose words could be read. At most 8 are read, all within 2.5 seconds. */
export async function withQuotedText(posts) {
  const quoting = posts.filter((post) => isQuotedPost(post?.embeddedTweet)).slice(0, MAX_QUOTED)
  if (quoting.length === 0) return posts
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const texts = new Map(await Promise.all(quoting.map(async (post) => [post, await quotedText(post.embeddedTweet, signal)])))
  return posts.map((post) => (texts.get(post) ? { ...post, quotedText: texts.get(post) } : post))
}
