// #719: a post over 280 (as X counts it) is kept only when the caller says the user agreed (`allow_long: true`).
import { HttpError } from './http.js'
import { xLength } from '../src/utils/xLength.js'

const POST_LIMIT = 280

export const longPostMessage = (chars) =>
  `Post is ${chars} characters as X counts them, over ${POST_LIMIT}. Ask the user; send allow_long: true to keep it (X Premium shows Show more).`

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
  const long = posts.filter((post) => typeof post?.text === 'string' && xLength(post.text) > POST_LIMIT)
  if (!long.length) return
  const before = await stored()
  for (const post of long) if (before.get(post.id) !== post.text) checkLong(post.text, false)
}
