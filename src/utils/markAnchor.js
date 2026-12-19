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

/**
 * Each mark, anchored against the posts it belongs to, with `post_index` (1-based, in draft order). A mark whose post no longer exists
 * is `gone` (its offsets unchanged, `post_index` null). `marks` are `{ post_id, start, end, quote, ... }`; the answer keeps their other
 * fields, is sorted by post order (gone marks last) and then by `start`, and holds new objects.
 */
export function marksOf(posts, marks) {
  const list = Array.isArray(posts) ? posts : []
  const anchored = marks.map((mark) => {
    const index = list.findIndex((post) => post !== null && typeof post === 'object' && post.id === mark.post_id)
    if (index === -1) return { ...mark, status: 'gone', post_index: null }
    return { ...mark, ...anchorMark(textOf(list[index]), mark), post_index: index + 1 }
  })
  const rank = (mark) => (mark.post_index === null ? Number.MAX_SAFE_INTEGER : mark.post_index)
  return anchored.sort((a, b) => rank(a) - rank(b) || a.start - b.start)
}
