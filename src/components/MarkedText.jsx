import { isCustomKind, kindClassOf, markKindOf } from '../utils/markKinds'
import { onTop } from '../utils/markStroke'
import { tokensOf } from '../utils/markWords'
import { detectRTL } from '../utils/textDir'
import './MarkedText.css'

// Marks that can be drawn: a whole range inside the text, of a known kind or a marker of the account. Stale ranges are not given here (the
// caller draws `ok` and `moved` only).
function usable(marks, length) {
  return marks
    .map((mark) => ({ ...mark, start: Math.max(0, mark.start), end: Math.min(length, mark.end) }))
    .filter((mark) => Number.isInteger(mark.start) && Number.isInteger(mark.end) && mark.end > mark.start && (markKindOf(mark.kind) || isCustomKind(mark.kind)))
}

// The mark a piece shows. Marks can overlap: `onTop` picks one (the one that starts later; the later in the list when nothing tells them apart),
// so a tap there opens that mark.
function markAt(marks, from, to) {
  let shown = null
  for (const mark of marks) {
    if (mark.start <= from && mark.end >= to && (!shown || onTop(mark, shown) >= 0)) shown = mark
  }
  return shown
}

// The text cut at every word edge and every mark edge, each piece with the mark it shows (or none) and the word it belongs to.
function piecesOf(text, marks) {
  const tokens = tokensOf(text)
  const cuts = new Set([0, text.length])
  for (const token of tokens) [token.from, token.to].forEach((at) => cuts.add(at))
  for (const mark of marks) [mark.start, mark.end].forEach((at) => cuts.add(at))
  const points = [...cuts].sort((a, b) => a - b)
  const pieces = []
  let t = 0
  for (let i = 0; i + 1 < points.length; i += 1) {
    const [from, to] = [points[i], points[i + 1]]
    while (tokens[t].to <= from) t += 1
    pieces.push({ from, to, token: tokens[t], mark: markAt(marks, from, to) })
  }
  return pieces
}

// A run of pieces under one mark (or none). Each piece is a span with the offsets of its word: a tap on a space or on a comma counts as the word.
function Run({ text, pieces }) {
  return pieces.map(({ from, to, token }) =>
    token.start === null ? (
      text.slice(from, to)
    ) : (
      <span key={from} data-start={token.start} data-end={token.end}>
        {text.slice(from, to)}
      </span>
    )
  )
}

/**
 * One post's text with its marks drawn (docs/plans/draft-marks.md 3.2). `marks`: [{ id, kind, start, end }], already anchored to this text.
 * The text keeps the editor's direction rule (`detectRTL`), not `dir="auto"`. Taps are not handled here: a parent reads `data-start` and
 * `data-end` of the target (event delegation) and `data-mark` of the `<mark>` around it. `brush` (the finger brush is on, brush plan 3.2) adds the
 * class that lets the browser pan the page up and down, but not sideways, over this text. A stroke's preview is not a prop: the caller gives the
 * marks as they will be once the stroke is lifted (`applyOutcome`), so the text looks the same before and after the lift.
 */
export default function MarkedText({ text, marks = [], brush = false }) {
  const body = String(text ?? '')
  const pieces = body ? piecesOf(body, usable(marks, body.length)) : []
  const groups = []
  for (const piece of pieces) {
    const last = groups.at(-1)
    if (last && last.mark === piece.mark) last.pieces.push(piece)
    else groups.push({ mark: piece.mark, pieces: [piece] })
  }
  return (
    <p className={brush ? 'marked-text marked-text--brush' : 'marked-text'} dir={detectRTL(body) ? 'rtl' : 'ltr'}>
      {groups.map(({ mark, pieces: run }) =>
        mark ? (
          <mark key={run[0].from} className={`mark mark--${kindClassOf(mark.kind)}`} data-mark={mark.id}>
            <Run text={body} pieces={run} />
          </mark>
        ) : (
          <Run key={run[0].from} text={body} pieces={run} />
        )
      )}
    </p>
  )
}
