import { useId } from 'react'
import Badge from '../ui/Badge'
import { markKindOf } from '../utils/markKinds'
import { useMarksContext } from '../utils/marksContext'
import './PostMarks.css'

// One mark as a row button (docs/plans/draft-marks.md 3.5). Line 1: the colour sample, the short label, the quote, and "Text changed" when
// the quote is no longer in the post. Line 2, only with a note: the note. The name is "<Short>, <UI label>: <quote>": it starts with the
// words the row shows (WCAG 2.5.3, label in name). The badge and the note are its description, so a screen reader hears them too.
function MarkRow({ mark, onOpen }) {
  const id = useId()
  const kind = markKindOf(mark.kind)
  const stale = mark.status === 'stale'
  const described = [stale && `${id}-stale`, mark.note && `${id}-note`].filter(Boolean).join(' ') || undefined
  return (
    <li>
      <button type="button" className="post-marks__row" aria-haspopup="dialog" aria-label={`${kind?.short ?? mark.kind}, ${kind?.label ?? mark.kind}: ${mark.quote}`} aria-describedby={described} onClick={() => onOpen(mark.id)}>
        <span className="post-marks__line">
          <span className={`post-marks__sample post-marks__sample--${mark.kind}`} aria-hidden="true">
            Aa
          </span>
          <span className="post-marks__kind">{kind?.short ?? mark.kind}</span>
          <span className="post-marks__quote" dir="auto">
            {mark.quote}
          </span>
          {stale && (
            <span id={`${id}-stale`} className="post-marks__badge">
              <Badge tone="warning">Text changed</Badge>
            </span>
          )}
        </span>
        {mark.note && (
          <span id={`${id}-note`} className="post-marks__note" dir="auto">
            {mark.note}
          </span>
        )}
      </button>
    </li>
  )
}

function MarkRows({ marks, onOpen }) {
  return (
    <ul className="post-marks">
      {marks.map((mark) => (
        <MarkRow key={mark.id} mark={mark} onOpen={onOpen} />
      ))}
    </ul>
  )
}

/**
 * The open marks of one post, in text order, under the post in both modes (3.5). Each row opens the mark dialog. Nothing when the post has
 * no mark, and nothing outside a marks provider (mark features not available).
 */
export default function PostMarks({ postId }) {
  const store = useMarksContext()
  const marks = store.marks.filter((mark) => mark.post_id === postId && mark.status !== 'gone')
  if (marks.length === 0) return null
  return <MarkRows marks={marks} onOpen={store.openMark} />
}

/** The marks whose post was removed, after the last post, under the heading "Marks on removed posts" (3.5). Nothing when there are none. */
export function RemovedPostMarks() {
  const store = useMarksContext()
  const headingId = useId()
  const marks = store.marks.filter((mark) => mark.status === 'gone')
  if (marks.length === 0) return null
  return (
    <section className="post-marks__removed" aria-labelledby={headingId}>
      <h2 id={headingId} className="post-marks__heading">
        Marks on removed posts
      </h2>
      <MarkRows marks={marks} onOpen={store.openMark} />
    </section>
  )
}
