import { xLength } from '../src/utils/xLength.js'

// Small answers about a draft for agents: counts and a short preview per post, never the full text.
// Length is the X weighted length (src/utils/xLength.js), the same count the editor shows.
const LIMIT = 280
const PREVIEW_CHARS = 40

const postsOf = (draft) => (Array.isArray(draft.posts) ? draft.posts : [])
// A locked post (#394) has no text here: its X length is the plain number kept with it (`xlen` stored, `x_length` in its structure).
const lockedLength = (post) => (Number.isInteger(post?.xlen) ? post.xlen : Number.isInteger(post?.x_length) ? post.x_length : null)
const charsOf = (post) => lockedLength(post) ?? xLength(typeof post?.text === 'string' ? post.text : '')
const imagesOf = (post) => (Array.isArray(post?.images) ? post.images.length : Number.isInteger(post?.image_count) ? post.image_count : 0)
// Image entries are { url } objects or, in older drafts, plain url strings.
const imageUrls = (post) => (Array.isArray(post?.images) ? post.images.map((image) => (typeof image === 'string' ? image : image?.url)) : [])
// The embedded tweet url as stored when it is a non-blank string; anything else (missing, null, blank, not a string) is null (#659).
const embedOf = (post) => (typeof post?.embeddedTweet === 'string' && post.embeddedTweet.trim() !== '' ? post.embeddedTweet : null)

// #657: one shape for the embed on every read. A non-blank string is returned as stored (not trimmed); null, a
// missing key, "" and blank text give null; any other type (an older fixture's object) is returned unchanged,
// because a read must not hide stored data.
const readableEmbed = (value) => {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') return value
  return value.trim() === '' ? null : value
}

/** The posts as reads give them: every post object has `embeddedTweet` (the url, or null). Writes nothing. */
export function readablePosts(posts) {
  if (!Array.isArray(posts)) return posts
  return posts.map((post) => (post && typeof post === 'object' && !Array.isArray(post) ? { ...post, embeddedTweet: readableEmbed(post.embeddedTweet) } : post))
}

/** The draft without its posts: id, title, state and counts; `mark_count` only when the draft row has it (GET /drafts with the marks flag on). */
export function summarize(draft) {
  const posts = postsOf(draft)
  return {
    id: draft.id,
    title: draft.title,
    is_published: draft.is_published,
    updated_at: draft.updated_at,
    published_at: draft.published_at,
    version: draft.version,
    ...(draft.locked ? { locked: true } : {}),
    post_count: posts.length,
    total_chars: posts.reduce((sum, post) => sum + charsOf(post), 0),
    over_limit_count: posts.filter((post) => charsOf(post) > LIMIT).length,
    image_count: posts.reduce((sum, post) => sum + imagesOf(post), 0),
    ...(Number.isInteger(draft.mark_count) ? { mark_count: draft.mark_count } : {})
  }
}

/**
 * The summary plus one line per post: 1-based index, length, room left, image count and a short preview.
 * With `withImages` (GET /drafts/:id/outline) each post also lists its image urls in order and its embedded
 * tweet url or null (#659); write results leave them out to stay short.
 */
export function outline(draft, { withImages = false } = {}) {
  return {
    ...summarize(draft),
    posts: postsOf(draft).map((post, i) => {
      const chars = charsOf(post)
      return {
        id: post?.id,
        index: i + 1,
        chars,
        remaining: LIMIT - chars,
        over_limit: chars > LIMIT,
        image_count: imagesOf(post),
        // A locked draft (#397): its preview stays '' (no text) and it has no embeddedTweet or image list (the server cannot say what the post holds).
        ...(withImages && !draft.locked ? { images: imageUrls(post), embeddedTweet: embedOf(post) } : {}),
        preview: Array.from(typeof post?.text === 'string' ? post.text : '').slice(0, PREVIEW_CHARS).join('')
      }
    })
  }
}
