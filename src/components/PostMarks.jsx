import { useId } from 'react'
import Badge from '../ui/Badge'
import PostLength from './PostLength'
import MediaReview from './MediaReview'
import { kindClassOf, sampleOf } from '../utils/markKinds'
import { markerInk } from '../utils/markerColors'
import { useKinds } from '../utils/customKinds'
import { useMarksContext } from '../utils/marksContext'
import './PostMarks.css'

const nameOf = (kind, id) => (kind ? (kind.short === kind.label ? kind.label : `${kind.short}, ${kind.label}`) : id)

export function MarkRow({ mark, onOpen }) {
  const id = useId()
  const pending = useMarksContext().undoPending?.(mark.post_id)
  const kind = useKinds().kindOf(mark.kind, mark.marker)
  const stale = mark.status === 'stale'
  const place = mark.quote
  const described = [stale && `${id}-stale`, mark.note && `${id}-note`].filter(Boolean).join(' ') || undefined
  return (
    <li>
      <button type="button" className="post-marks__row" aria-haspopup="dialog" aria-label={`${nameOf(kind, mark.kind)}: ${place}`} aria-describedby={described} disabled={pending} onClick={() => onOpen(mark.id)}>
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

export function MarkSummary({ postId, text, number, total }) {
  const store = useMarksContext()
  const words = store.marks.filter(mark => mark.post_id === postId && (mark.target ?? 'text') === 'text' && mark.status !== 'gone')
  return (
    <div className="mark-summary">
      <bdi className="mark-view__number">{number}/{total}</bdi>
      {words.length > 0 && (
        <ul className="post-marks">
          {words.slice(0, 3).map(mark => <MarkRow key={mark.id} mark={mark} onOpen={store.openMark} />)}
          {words.length > 3 && (
            <li><button type="button" className="mark-summary__more" onClick={() => store.setPanel('review')} aria-label="Review all marks">+{words.length - 3}</button></li>
          )}
        </ul>
      )}
      <PostLength postId={postId} text={text} number={number} />
    </div>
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

export default function PostMarks({ postId, media = false, number, requestsOnly = false }) {
  const store = useMarksContext()
  const marks = store.marks.filter((mark) => mark.post_id === postId && mark.status !== 'gone' && (!requestsOnly || (mark.target ?? 'text') !== 'text'))
  if (!media && !marks.length) return null
  if (requestsOnly && !media && marks.every(mark => mark.kind === 'post_length' && !mark.failed)) return null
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
