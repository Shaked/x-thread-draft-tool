import { isCustomKind, kindClassOf, markKindOf } from '../utils/markKinds'
import { markerInk } from '../utils/markerColors'
import { useKinds } from '../utils/customKinds'
import { onTop } from '../utils/markStroke'
import { tokensOf } from '../utils/markWords'
import { detectRTL } from '../utils/textDir'
import './MarkedText.css'

function usable(marks, length) {
  return marks
    .map((mark) => ({ ...mark, start: Math.max(0, mark.start), end: Math.min(length, mark.end) }))
    .filter((mark) => Number.isInteger(mark.start) && Number.isInteger(mark.end) && mark.end > mark.start && (markKindOf(mark.kind) || isCustomKind(mark.kind)))
}

function markAt(marks, from, to) {
  let shown = null
  for (const mark of marks) {
    if (mark.start <= from && mark.end >= to && (!shown || onTop(mark, shown) >= 0)) shown = mark
  }
  return shown
}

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

export default function MarkedText({ text, marks = [], brush = false }) {
  const { kindOf } = useKinds()
  const ink = mark => {
    const kind = kindOf(mark.kind, mark.marker)
    return markerInk(kind?.color, kind?.underline)
  }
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
          <mark {...ink(mark)} key={run[0].from} className={`mark mark--${kindClassOf(mark.kind)}`} data-mark={mark.id}>
            <Run text={body} pieces={run} />
          </mark>
        ) : (
          <Run key={run[0].from} text={body} pieces={run} />
        )
      )}
    </p>
  )
}
