import { useId } from 'react'
import Badge from '../ui/Badge'
import MediaReview from './MediaReview'
import { kindClassOf, sampleOf } from '../utils/markKinds'
import { markerInk } from '../utils/markerColors'
import { useKinds } from '../utils/customKinds'
import { useMarksContext } from '../utils/marksContext'
import './PostMarks.css'

const nameOf = (kind, id) => (kind ? (kind.short === kind.label ? kind.label : `${kind.short}, ${kind.label}`) : id)

function MarkRow({ mark, onOpen }) {
  const id = useId()
  const kind = useKinds().kindOf(mark.kind, mark.marker)
  const stale = mark.status === 'stale'
  const place = mark.quote
  const described = [stale && `${id}-stale`, mark.note && `${id}-note`].filter(Boolean).join(' ') || undefined
  return (
    <li>
      <button type="button" className="post-marks__row" aria-haspopup="dialog" aria-label={`${nameOf(kind, mark.kind)}: ${place}`} aria-describedby={described} onClick={() => onOpen(mark.id)}>
        <span className="post-marks__line">
          <span {...markerInk(kind?.color, kind?.underline)} className={`post-marks__sample post-marks__sample--${kindClassOf(mark.kind)}`} aria-hidden="true">
            {sampleOf(kind)}
          </span>
          <span className="post-marks__kind" dir="auto">
            {kind?.short ?? mark.kind}
          </span>
          <span className="post-marks__quote" dir="auto">
            {place}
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

function MarkRows({ marks, onOpen, media, number }) {
  const words = marks.filter((mark) => (mark.target ?? 'text') === 'text')
  const requests = marks.filter((mark) => (mark.target ?? 'text') !== 'text')
  return (
    <>
      {(media || requests.length > 0) && <MediaReview marks={requests} number={number} />}
      {words.length > 0 && (
        <ul className="post-marks">
          {words.map((mark) => <MarkRow key={mark.id} mark={mark} onOpen={onOpen} />)}
        </ul>
      )}
    </>
  )
}

export default function PostMarks({ postId, media = false, number }) {
  const store = useMarksContext()
  const marks = store.marks.filter((mark) => mark.post_id === postId && mark.status !== 'gone')
  if (!media && marks.length === 0) return null
  return <MarkRows marks={marks} onOpen={store.openMark} media={media} number={number} />
}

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
