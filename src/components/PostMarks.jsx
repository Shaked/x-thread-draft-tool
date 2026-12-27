import { useId } from 'react'
import Badge from '../ui/Badge'
import Icon from '../ui/Icon'
import { kindClassOf, sampleOf } from '../utils/markKinds'
import { useKinds } from '../utils/customKinds'
import { useMarksContext } from '../utils/marksContext'
import './PostMarks.css'

// One mark as a row button (docs/plans/draft-marks.md 3.5). Line 1: the colour sample, the short label, the quote, and "Text changed" when
// the quote is no longer in the post. Line 2, only with a note: the note. The name is "<Short>, <UI label>: <quote>": it starts with the
// words the row shows (WCAG 2.5.3, label in name). The badge and the note are its description, so a screen reader hears them too.
// A mark on an image, the embedded post or a whole post (docs/plans/mark-media.md 3.3): an icon in place of the colour sample, and where it
// points in place of the quote.
const MEDIA_ICONS = { image: 'image', embed: 'link', post: 'plus' }
const STALE_WORDS = { text: 'Text changed', image: 'Image removed', embed: 'Embed changed' }
function placeOf(mark) {
  if (mark.target === 'image') return mark.image_index ? `Image ${mark.image_index}` : 'Image'
  if (mark.target === 'embed') return 'Embedded post'
  if (mark.target === 'post') return 'Whole post'
  return mark.quote
}

// "<Short>, <UI label>", or the label alone where they are the same (a marker of the account).
const nameOf = (kind, id) => (kind ? (kind.short === kind.label ? kind.label : `${kind.short}, ${kind.label}`) : id)

function MarkRow({ mark, onOpen }) {
  const id = useId()
  const kind = useKinds().kindOf(mark.kind)
  const target = mark.target ?? 'text'
  const stale = mark.status === 'stale'
  const place = placeOf({ ...mark, target })
  const described = [stale && `${id}-stale`, mark.note && `${id}-note`].filter(Boolean).join(' ') || undefined
  return (
    <li>
      <button type="button" className="post-marks__row" aria-haspopup="dialog" aria-label={`${nameOf(kind, mark.kind)}: ${place}`} aria-describedby={described} onClick={() => onOpen(mark.id)}>
        <span className="post-marks__line">
          {target === 'text' ? (
            <span className={`post-marks__sample post-marks__sample--${kindClassOf(mark.kind)}`} aria-hidden="true">
              {sampleOf(kind)}
            </span>
          ) : (
            <span className="post-marks__sample post-marks__sample--media" aria-hidden="true">
              <Icon name={MEDIA_ICONS[target]} />
            </span>
          )}
          <span className="post-marks__kind" dir="auto">
            {kind?.short ?? mark.kind}
          </span>
          <span className="post-marks__quote" dir="auto">
            {place}
          </span>
          {stale && (
            <span id={`${id}-stale`} className="post-marks__badge">
              <Badge tone="warning">{STALE_WORDS[target]}</Badge>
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
