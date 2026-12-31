import { useEffect, useRef, useState } from 'react'
import Badge from '../ui/Badge'
import Button from '../ui/Button'
import Field from '../ui/Field'
import Select from '../ui/Select'
import Skeleton from '../ui/Skeleton'
import { marksApi } from '../utils/api'
import { useKinds } from '../utils/customKinds'
import { useMarksContext } from '../utils/marksContext'
import { agoText } from './HistoryPanel'
import './MarkHistory.css'

const CLOSED = { resolved: ['Fixed', 'success'], dismissed: ['Dismissed', 'neutral'], unknown: ['Cleared', 'neutral'] }
const PLACE = {
  text: { stale: 'The words changed', none: 'Choose new words' },
  image: { stale: 'The image was removed', none: 'No images in this draft' },
  embed: { stale: 'The embedded post changed', none: 'No embedded posts in this draft' },
  post: { none: 'No posts in this draft' }
}
const urlOf = (image) => (typeof image === 'string' ? image : image?.url)

/** The places a mark of this target can go to, as `[{ label, place }]`. Words are chosen in the thread. */
function placesFor(target, posts) {
  return posts.flatMap((post, index) => {
    const label = `Post ${index + 1}`
    if (target === 'post') return [{ label, place: { post_id: post.id } }]
    if (target === 'embed') return post.embeddedTweet ? [{ label, place: { post_id: post.id, embed: post.embeddedTweet } }] : []
    return (post.images ?? []).map((image, at) => ({ label: `${label}, image ${at + 1}`, place: { post_id: post.id, image: urlOf(image) } }))
  })
}

function lostWords(mark) {
  if (mark.place === 'gone') return 'The post was removed'
  if (mark.place === 'unknown') return 'The old place was not saved'
  return PLACE[mark.target]?.stale
}

function whereWas(mark) {
  if (!mark.post_id) return 'Post not saved'
  const post = mark.post_index ? `Post ${mark.post_index}` : 'Removed post'
  if (mark.target === 'image') return mark.image_index ? `${post}, image ${mark.image_index}` : `${post}, an image`
  if (mark.target === 'embed') return `${post}, embedded post`
  return post
}

function NewPlace({ mark, name, busy, reopen, chooseWords }) {
  const { posts } = useMarksContext()
  const [chosen, setChosen] = useState('0')
  if (mark.target === 'text') return <Button size="sm" disabled={busy} ariaLabel={`Choose new words for ${name}`} onClick={chooseWords}>Choose new words</Button>
  const places = placesFor(mark.target, posts)
  if (places.length === 0) return <p className="mark-history__soft">{PLACE[mark.target].none}</p>
  return (
    <div className="mark-history__place">
      <Field label="New place">
        <Select value={chosen} options={places.map(({ label }, at) => ({ value: String(at), label }))} onChange={setChosen} disabled={busy} />
      </Field>
      <Button size="sm" loading={busy} ariaLabel={`Reopen ${name}`} onClick={() => reopen((places[Number(chosen)] ?? places[0]).place)}>Reopen</Button>
    </div>
  )
}

function ClosedRow({ mark, onReopened, close }) {
  const { reopen, setPlacing, notify } = useMarksContext()
  const kind = useKinds().kindOf(mark.kind, mark.marker)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [lost, setLost] = useState(!['ok', 'moved'].includes(mark.place))
  const [word, tone] = CLOSED[mark.closed_as]
  const name = `${kind?.label ?? mark.kind}, ${whereWas(mark)}`

  async function open(place) {
    setBusy(true)
    setError(null)
    const result = await reopen(mark.id, place)
    setBusy(false)
    if (result.ok) {
      notify('Mark reopened', 'neutral')
      return onReopened(mark.id)
    }
    if (result.code === 'place_needed') setLost(true)
    else setError(result.message)
  }

  return (
    <li className="mark-history__row" aria-label={name}>
      <div className="mark-history__head">
        <strong dir="auto">{kind?.label ?? mark.kind}</strong>
        <Badge tone={tone}>{word}</Badge>
        <time dateTime={mark.closed_at} className="mark-history__soft">{agoText(mark.closed_at)}</time>
      </div>
      <p className="mark-history__soft">{whereWas(mark)}</p>
      {kind?.custom && <p dir="auto">{kind.en}</p>}
      {mark.quote && mark.target === 'text' && <p dir="auto" className="mark-history__words">{mark.quote}</p>}
      {mark.note && <p dir="auto" className="mark-history__words">{mark.note}</p>}
      {mark.place === 'moved' && !lost && <p className="mark-history__soft">The words moved. Check the place after you reopen.</p>}
      {lost && <p className="mark-history__soft" role="status">{lostWords({ ...mark, place: ['ok', 'moved'].includes(mark.place) ? 'stale' : mark.place })}</p>}
      {error && <p role="alert">{error}</p>}
      {lost
        ? <NewPlace {...{ mark, name, busy }} reopen={open} chooseWords={() => { setPlacing({ id: mark.id, label: kind?.label ?? mark.kind }); close() }} />
        : <Button size="sm" icon="undo" loading={busy} ariaLabel={`Reopen ${name}`} onClick={() => open()}>Reopen</Button>}
    </li>
  )
}

export default function MarkHistory({ close }) {
  const { draftId } = useMarksContext()
  const [pages, setPages] = useState({ marks: [], more: false, state: 'loading' })
  const [asked, setAsked] = useState({ offset: 0, seq: 0 })
  const root = useRef(null)

  useEffect(() => {
    let active = true
    marksApi.history(draftId, asked.offset).then(
      (answer) => active && setPages((now) => {
        const seen = new Set(now.marks.map((mark) => mark.id))
        return { marks: [...now.marks, ...answer.marks.filter((mark) => !seen.has(mark.id))], more: answer.more, state: 'ready' }
      }),
      () => active && setPages((now) => ({ ...now, state: 'failed' }))
    )
    return () => {
      active = false
    }
  }, [draftId, asked])

  // These buttons go away when pressed, so the focus moves to the list.
  const focusList = () => root.current?.focus({ preventScroll: true })
  const ask = () => {
    focusList()
    setPages((now) => ({ ...now, state: 'loading' }))
    setAsked(({ seq }) => ({ offset: pages.marks.length, seq: seq + 1 }))
  }
  const reopened = (id) => {
    focusList()
    setPages((now) => ({ ...now, marks: now.marks.filter((one) => one.id !== id) }))
  }
  const { marks, more, state } = pages
  return (
    <div ref={root} className="mark-history__list" tabIndex={-1} role="group" aria-label="Cleared marks">
      {marks.length > 0 && (
        <ul className="mark-history">
          {marks.map((mark) => (
            <ClosedRow key={mark.id} mark={mark} close={close} onReopened={reopened} />
          ))}
        </ul>
      )}
      {state === 'loading' && <Skeleton />}
      {state === 'ready' && marks.length === 0 && !more && <p className="mark-history__soft">No cleared marks yet</p>}
      {state === 'failed' && <p role="alert">The history did not load.</p>}
      {state === 'failed' && <Button size="sm" icon="sync" onClick={ask}>Try again</Button>}
      {state === 'ready' && more && <Button size="sm" onClick={ask}>Show older marks</Button>}
    </div>
  )
}
