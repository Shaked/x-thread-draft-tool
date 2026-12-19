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
