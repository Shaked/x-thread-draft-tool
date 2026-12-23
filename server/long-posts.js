// #719: a post over 280 (as X counts it) is kept only when the caller says the user agreed (`allow_long: true`).
import { HttpError } from './http.js'
import { xLength } from '../src/utils/xLength.js'

const POST_LIMIT = 280

export const longPostMessage = (chars, which = 'Post') =>
  `${which} is ${chars} characters as X counts them, over ${POST_LIMIT}. Ask the user; send allow_long: true to keep it (X Premium shows Show more).`

/**
 * The refusal of a posts list names every long post at once (#1045), so an assistant fixes them all before it sends the thread
 * again. `long` is [{ position, chars }], position 1 for the first post; `total` is the length of the list.
 */
function longPostsMessage(long, total) {
  if (total === 1) return longPostMessage(long[0].chars)
  if (long.length === 1) return longPostMessage(long[0].chars, `Post ${long[0].position}`)
  const list = long.map(({ position, chars }) => `post ${position} (${chars})`).join(', ')
  return `${long.length} posts are over ${POST_LIMIT} characters as X counts them: ${list}. Ask the user; send allow_long: true to keep them (X Premium shows Show more).`
}

/** The opt-in of a request body: absent is false; anything but a boolean is a 400. */
export function allowLongOf(body) {
  if (body?.allow_long === undefined) return false
  if (typeof body.allow_long !== 'boolean') throw new HttpError(400, 'allow_long must be true or false')
  return body.allow_long
}

/** Refuses one text over 280 unless `allowed`. */
export function checkLong(text, allowed) {
  const chars = typeof text === 'string' ? xLength(text) : 0
  if (chars > POST_LIMIT && !allowed) throw new HttpError(400, longPostMessage(chars))
}

/**
 * A posts list: the browser editor (via 'session') stays free; every other caller needs the opt-in for a post over 280.
 * A post sent back with the text the draft already stores is not a new long post (a reorder, or an edit of another post):
 * `stored()` answers the stored texts by post id, and is read only when a post is over 280.
 */
export async function checkPostsLong(caller, body, posts, stored = async () => new Map()) {
  const allowed = allowLongOf(body)
  if (caller?.via === 'session' || allowed) return
  const long = posts
    .map((post, i) => ({ post, position: i + 1, chars: typeof post?.text === 'string' ? xLength(post.text) : 0 }))
    .filter(({ chars }) => chars > POST_LIMIT)
  if (!long.length) return
  const before = await stored()
  const refused = long.filter(({ post }) => before.get(post.id) !== post.text)
  if (refused.length) throw new HttpError(400, longPostsMessage(refused, posts.length))
}
