// Anchoring of a mark to the text of its post (docs/plans/draft-marks.md 4.2). The one function for the server (the marks routes)
// and the browser (the mark views): a mark stores a range and the quote that was there, and the text can change later.
// Offsets are UTF-16 code units of the stored post text, as JavaScript string indexes give them.

/** Every index at which `quote` starts in `text`, overlapping matches included. */
function occurrences(text, quote) {
  const found = []
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) found.push(at)
  return found
}

/**
 * Where a mark is now. `{ status, start, end }`:
 * - `ok`: the text at [start, end) is the quote;
 * - `moved`: the quote is elsewhere in the text; the occurrence that starts nearest the stored start wins (a tie takes the earlier one);
 * - `stale`: the quote is not in the text; the stored offsets come back unchanged.
 */
export function anchorMark(text, { start, end, quote }) {
  const stale = { status: 'stale', start, end }
  if (typeof text !== 'string' || typeof quote !== 'string' || quote === '') return stale
  if (text.slice(start, end) === quote) return { status: 'ok', start, end }
  let best = -1
  for (const at of occurrences(text, quote)) {
    if (best === -1 || Math.abs(at - start) < Math.abs(best - start)) best = at
  }
  return best === -1 ? stale : { status: 'moved', start: best, end: best + quote.length }
}

const textOf = (post) => (post !== null && typeof post === 'object' && typeof post.text === 'string' ? post.text : '')
const imageUrlsOf = (post) => (Array.isArray(post?.images) ? post.images.map((image) => (typeof image === 'string' ? image : image?.url)) : [])

/**
 * Where a mark that is not on words is now (docs/plans/mark-media.md 4.2). Its `quote` holds what it was put on: the image's address, or
 * the embedded post's address. A post mark is `ok` while its post exists. An image mark is `ok` with `image_index` (1-based) while the post
 * holds that image, else `stale`; an embed mark is `ok` while the post still embeds that address, else `stale`.
 */
function placeOf(post, mark) {
  if (mark.target === 'post') return { status: 'ok' }
  if (mark.target === 'embed') return { status: post.embeddedTweet && post.embeddedTweet === mark.quote ? 'ok' : 'stale' }
  const index = imageUrlsOf(post).indexOf(mark.quote)
  return index === -1 ? { status: 'stale', image_index: null } : { status: 'ok', image_index: index + 1 }
}

// The order inside one post: marks on words by start, then the marks of its images in image order, its embedded post, and the whole post.
const RANK = { text: 0, image: 1, embed: 2, post: 3 }
const order = (mark) => [RANK[mark.target ?? 'text'] ?? 4, mark.start ?? mark.image_index ?? 0]
// Two requests on one post are listed in the order they were made; a mark with no time (shown before its POST answered) goes last. The
// times are compared as text: the server's keep their microseconds, and one list holds times of one format.
const madeOrder = (a, b) => {
  const [first, second] = [a.created_at ?? '\uffff', b.created_at ?? '\uffff'].map(String)
  return first < second ? -1 : first > second ? 1 : 0
}

/**
 * Each mark, anchored against the posts it belongs to, with `post_index` (1-based, in draft order). A mark whose post no longer exists
 * is `gone` (its offsets unchanged, `post_index` null). `marks` are `{ post_id, start, end, quote, ... }`, with `target` for a mark on an
 * image, an embedded post or a whole post; the answer keeps their other fields, is sorted by post order (gone marks last), then marks on
 * words by `start` before the others, and holds new objects.
 */
export function marksOf(posts, marks) {
  const list = Array.isArray(posts) ? posts : []
  const anchored = marks.map((mark) => {
    const index = list.findIndex((post) => post !== null && typeof post === 'object' && post.id === mark.post_id)
    if (index === -1) return { ...mark, status: 'gone', post_index: null }
    const place = (mark.target ?? 'text') === 'text' ? anchorMark(textOf(list[index]), mark) : placeOf(list[index], mark)
    return { ...mark, ...place, post_index: index + 1 }
  })
  const rank = (mark) => (mark.post_index === null ? Number.MAX_SAFE_INTEGER : mark.post_index)
  return anchored.sort((a, b) => {
    const [kindA, atA] = order(a)
    const [kindB, atB] = order(b)
    return rank(a) - rank(b) || kindA - kindB || atA - atB || madeOrder(a, b)
  })
}
