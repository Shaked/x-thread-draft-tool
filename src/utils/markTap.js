// What a tap on a word does in mark mode (docs/plans/draft-marks.md 3.3). A pure function: the answer depends only on the post's text, the
// marks drawn on it and the selected colour, like a highlighter. There is no "active" mark and no hidden state.
import { onTop } from './markStroke'
import { wordsOf } from './markWords'

// A mark is at most this long (the column check of 026_draft_marks.sql and the route limit).
const MAX_LENGTH = 1000

const covers = (mark, word) => mark.start < word.end && mark.end > word.start

// The mark a tap on a covered word opens: the one `onTop` puts on top (the later in the list when nothing tells them apart), as `MarkedText` draws it.
const shownAt = (marks, word) => marks.filter((mark) => covers(mark, word)).reduce((top, mark) => (!top || onTop(mark, top) >= 0 ? mark : top), null)

// The nearest mark of the chosen kind that covers the neighbour word (the earlier one when several do).
const touching = (marks, neighbour, kind) =>
  neighbour ? marks.filter((mark) => mark.kind === kind && covers(mark, neighbour)).sort((a, b) => a.start - b.start)[0] : undefined

/**
 * `{ text, marks, word: { start, end }, kind }`: the post's text, the marks drawn on it (`[{ id, kind, start, end }]`, already anchored; stale
 * ones are not given), the offsets of the tapped word (a tap on a space gives the word before it) and the selected kind. Answers one of:
 * - `{ type: 'open', id }`: the word is inside a mark (rule 1);
 * - `{ type: 'grow', id, start, end }`: the word is right before or after a mark of the chosen kind, which grows to cover it and what lies
 *   between (rule 2; the earlier mark when both sides touch). A mark that would pass 1000 characters does not grow: the tap makes a new one;
 * - `{ type: 'create', start, end }`: a new mark of the chosen kind on this word (rule 3; the caller opens the dialog first for a note);
 * - `{ type: 'none' }`: the offsets are not a word of this text (a tap on an empty line, or on the gap between posts, never gets here).
 */
export function tapOutcome({ text, marks, word, kind }) {
  const words = wordsOf(text)
  const at = words.findIndex((candidate) => candidate.start === word.start && candidate.end === word.end)
  if (at === -1) return { type: 'none' }
  const open = shownAt(marks, word)
  if (open) return { type: 'open', id: open.id }
  const before = touching(marks, words[at - 1], kind)
  const after = touching(marks, words[at + 1], kind)
  if (before && word.end - before.start <= MAX_LENGTH) return { type: 'grow', id: before.id, start: before.start, end: word.end }
  if (after && after.end - word.start <= MAX_LENGTH) return { type: 'grow', id: after.id, start: word.start, end: after.end }
  return { type: 'create', start: word.start, end: word.end }
}
