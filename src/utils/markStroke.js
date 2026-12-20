// The rules of a finger stroke in mark mode (docs/plans/draft-marks-brush.md 3.3 and 3.4). Pure functions: the answer depends only on the
// post's text, the marks drawn on it and the chosen kind, so each rule is checked in a unit test and the screen, the preview and the writes agree.
import { wordsOf } from './markWords'

// A mark is at most this long (the column check of 026_draft_marks.sql and the route limit).
const MAX_LENGTH = 1000

const covers = (mark, word) => mark.start < word.end && mark.end > word.start
const overlaps = (mark, range) => mark.start < range.end && mark.end > range.start
const hasNote = (mark) => typeof mark.note === 'string' && mark.note.length > 0

/**
 * The drawing rule for two marks on the same piece of text (3.4, "Drawing"), the one rule of saved marks and of the preview. Answers a number
 * like a sort comparator: above 0 when `a` is drawn over `b` (and opened by a tap), below 0 when `b` is, 0 when nothing tells them apart (the
 * caller then takes the later one in the list). The one that starts later wins; on the same start the shorter one, so a mark inside another
 * always shows; on the same range the one made later (`created_at`; a mark that has none yet, and the preview, count as the newest).
 */
export function onTop(a, b) {
  if (a.start !== b.start) return a.start - b.start
  if (a.end !== b.end) return b.end - a.end
  if (!a.created_at && !b.created_at) return 0
  if (a.created_at === b.created_at) return 0
  if (!a.created_at) return 1
  if (!b.created_at) return -1
  return a.created_at > b.created_at ? 1 : -1
}

/**
 * The range of a stroke (3.3): `first` is the word the stroke began on and `current` the word under the finger, each `{ start, end }`. The
 * range runs from the smaller start to the larger end, whichever way the finger went (the order is the text's, never the screen's, so it is
 * the same in Hebrew and in English). `null` when it is longer than 1000 UTF-16 units, or does not lie inside the text.
 */
export function strokeRange(text, first, current) {
  if (!first || !current) return null
  const start = Math.min(first.start, current.start)
  const end = Math.max(first.end, current.end)
  if (start < 0 || end > String(text ?? '').length || end <= start || end - start > MAX_LENGTH) return null
  return { start, end }
}

// The words right before and right after a range (the neighbour words of M3.3 rule 2).
function neighbours(text, range) {
  const words = wordsOf(text)
  return [words.filter((word) => word.end <= range.start).at(-1), words.find((word) => word.start >= range.end)]
}

/**
 * `{ text, marks, range, kind }`: the post's text, the marks drawn on it (`[{ id, kind, start, end, note? }]`, `ok` and `moved` only, as for
 * `tapOutcome`), the stroke's range and the chosen kind. Answers one of (3.4):
 * - `{ type: 'create', start, end }`: no mark of the kind is on or next to the range (rule 1; also when a join would pass 1000, rule 3). The
 *   caller opens the dialog first for a note;
 * - `{ type: 'merge', id, start, end, absorb: [ids] }`: the stroke joins the marks of the kind that it touches (rule 2): `id` is the keeper,
 *   which gets the joined range, and `absorb` are the marks without a note that it takes in. For a note too, with no dialog;
 * - `{ type: 'none' }`: the stroke lies inside a mark of its kind and nothing joins (rule 4), or the range is not usable.
 * Marks of other kinds are never changed, and a mark with a note is never absorbed.
 */
export function strokeOutcome({ text, marks, range, kind }) {
  if (!range || range.end <= range.start || range.end - range.start > MAX_LENGTH) return { type: 'none' }
  const [before, after] = neighbours(text, range)
  const same = marks
    .filter((mark) => mark.kind === kind && (overlaps(mark, range) || (before && covers(mark, before)) || (after && covers(mark, after))))
    .sort((a, b) => a.start - b.start)
  if (!same.length) return { type: 'create', start: range.start, end: range.end }
  const keeper = same.find(hasNote) ?? same[0]
  const absorbed = same.filter((mark) => mark !== keeper && !hasNote(mark))
  const joined = [range, keeper, ...absorbed]
  const start = Math.min(...joined.map((part) => part.start))
  const end = Math.max(...joined.map((part) => part.end))
  if (end - start > MAX_LENGTH) return { type: 'create', start: range.start, end: range.end }
  if (start === keeper.start && end === keeper.end && !absorbed.length) return { type: 'none' }
  return { type: 'merge', id: keeper.id, start, end, absorb: absorbed.map((mark) => mark.id) }
}

/**
 * The marks as they will be once the stroke is lifted (3.3): what `MarkedText` draws while the finger is down. `create` adds the new mark as
 * `{ id: 'preview', kind, start, end }` with no `created_at` (the newest); `merge` gives the keeper the joined range and leaves out the absorbed
 * marks; `none` changes nothing. Nothing is mutated.
 */
export function applyOutcome(marks, outcome, kind) {
  if (outcome.type === 'create') return [...marks, { id: 'preview', kind, start: outcome.start, end: outcome.end }]
  if (outcome.type === 'merge') {
    return marks
      .filter((mark) => !outcome.absorb.includes(mark.id))
      .map((mark) => (mark.id === outcome.id ? { ...mark, start: outcome.start, end: outcome.end } : mark))
  }
  return marks
}

/**
 * What "Remove word" does to a mark (3.7): `text` is the post's text, `range` the mark's range (`{ start, end }`, in the dialog the one the word
 * buttons may have grown) and `word` the tapped word. The words of the post inside the range, before and after the tapped one, decide:
 * - `{ type: 'trim', start, end }`: the word is the first or the last one; the mark now starts at the next word's start, or ends at the previous
 *   word's end. The space and the edge punctuation next to the word leave with it;
 * - `{ type: 'split', left: { start, end }, right: { start, end } }`: words on both sides. The left part is the mark's start to the end of the
 *   word before, the right part the start of the word after to the mark's end (the caller gives the left one the mark's id and makes the right);
 * - `{ type: 'all' }`: the word is all the mark holds (nothing to keep); `{ type: 'none' }`: the word is not inside the range.
 * A mark that starts or ends inside a word (edit mode) keeps the part of that edge word that it holds, because its own start or end stays.
 */
export function withoutWord(text, range, word) {
  if (!range || !word) return { type: 'none' }
  const inside = wordsOf(text).filter((candidate) => overlaps(candidate, range))
  if (!inside.some((candidate) => candidate.start === word.start && candidate.end === word.end)) return { type: 'none' }
  const before = inside.filter((candidate) => candidate.end <= word.start).at(-1)
  const after = inside.find((candidate) => candidate.start >= word.end)
  if (before && after) return { type: 'split', left: { start: range.start, end: before.end }, right: { start: after.start, end: range.end } }
  if (after) return { type: 'trim', start: after.start, end: range.end }
  if (before) return { type: 'trim', start: range.start, end: before.end }
  return { type: 'all' }
}

// A tapped word that starts further than this into the quote makes the quote start nearer to it (3.7), so the bold word is on its first lines.
const QUOTE_LEAD = 24

/**
 * The quote of the mark dialog as pieces, `{ cut, before, word, after }`, so the tapped word can be bold (3.7). `range` is the mark's range and
 * `word` the tapped word (none: the whole quote is `before`, as without the brush). The dialog clips the quote to two lines, and a stroke makes long
 * marks, so when the word starts more than 24 UTF-16 units into the quote, the quote starts at the earliest word start that is at most 24 units
 * before the word, and `cut` is true (the dialog writes "… " first).
 */
export function quoteAround(text, range, word) {
  const whole = String(text ?? '').slice(range.start, range.end)
  // A mark that starts or ends inside the tapped word (edit mode) holds only part of it: the bold piece is that part.
  const piece = word && { start: Math.max(word.start, range.start), end: Math.min(word.end, range.end) }
  if (!piece || piece.end <= piece.start) return { cut: false, before: whole, word: '', after: '' }
  const cut = piece.start - range.start > QUOTE_LEAD
  const near = wordsOf(text).filter((candidate) => candidate.start >= range.start && candidate.start <= piece.start && piece.start - candidate.start <= QUOTE_LEAD)
  const from = cut ? Math.min(piece.start, ...near.map((candidate) => candidate.start)) : range.start
  return { cut, before: text.slice(from, piece.start), word: text.slice(piece.start, piece.end), after: text.slice(piece.end, range.end) }
}
