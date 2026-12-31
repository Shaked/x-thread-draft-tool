import { useEffect, useId, useRef, useState } from 'react'
import MarkerPanel, { QuickMarker } from './MarkerPanel'
import Badge from '../ui/Badge'
import Button from '../ui/Button'
import Field from '../ui/Field'
import IconButton from '../ui/IconButton'
import Input from '../ui/Input'
import Select from '../ui/Select'
import { useKinds } from '../utils/customKinds'
import { DIAGRAM_DEFAULTS, DIAGRAM_DIRECTIONS, DIAGRAM_LANGUAGES } from '../utils/markKinds'
import { useMarksContext } from '../utils/marksContext'
import './MarkMedia.css'

const HELP = {
  note: 'What should change?',
  post_length: 'Fit in 280 unless specified',
  diagram: 'Steps (optional)',
  find_mine: 'What to look for (optional)',
  add_image: 'Describe the image (optional)',
  add_gif: 'Describe the GIF (optional)',
  add_embed: 'Which post? (optional)'
}
const option = ({ id, label }) => ({ value: id, label })
const languages = DIAGRAM_LANGUAGES.map(option)
const directions = DIAGRAM_DIRECTIONS.map(option)
const staleWords = (mark) => mark.target === 'image' ? 'Image removed' : 'Embed changed'

function hint(marks, hasImages) {
  const stale = marks.find((mark) => mark.status === 'stale')
  if (stale) return staleWords(stale)
  const requests = marks.filter((mark) => mark.target === 'post').map((mark) => mark.kind)
  const count = (kind) => requests.filter((one) => one === kind).length
  if (requests.includes('add_gif')) return hasImages || requests.includes('add_image') || requests.includes('diagram') ? 'X shows a GIF only when it is alone in a post.' : 'AI will add a GIF.'
  if (count('find_mine') === 1 && count('add_embed') === 1) return 'AI will find and embed one of my posts.'
  if (requests.includes('diagram') && requests.includes('add_image')) return 'AI will add an image and a diagram.'
  if (requests.includes('diagram')) return 'AI will infer the steps and language.'
  if (requests.includes('find_mine')) return 'AI will search my past X posts.'
  if (requests.includes('add_embed')) return 'AI will find a post to embed.'
  if (count('add_image') > 1) return `AI will add ${count('add_image')} images.`
  if (count('add_image')) return 'Tap Image again for another.'
  if (requests.includes('post_length')) return 'AI will adjust the post length.'
  return 'AI will use this post for context.'
}

function targetOf(mark) {
  if (mark.target === 'image') return mark.image_index ? `Image ${mark.image_index}` : 'Image'
  if (mark.target === 'embed') return 'Embedded post'
  return 'Whole post'
}

function RequestMarker({ description, mark, note, media, setNeedNote }) {
  const [adding, setAdding] = useState(false)
  return (
    <>
      <Button size="sm" icon="plus" disabled={mark.clearing || mark.saving} ariaLabel={`New marker for ${description}`} onClick={() => setAdding(true)}>
        {note.trim() ? 'Save note as marker' : 'New marker'}
      </Button>
      {adding && (
        <MarkerPanel ariaLabel="New marker" onClose={() => setAdding(false)}>
          <QuickMarker target={mark.target} note={note} onCancel={() => setAdding(false)} onApply={marker => {
            media.change(mark, { ...requestType(mark, marker.kind ?? marker.id), note: note.trim() })
            setAdding(false)
            setNeedNote(false)
          }} />
        </MarkerPanel>
      )}
    </>
  )
}

function requestType(mark, kind) {
  if (kind === 'diagram') return { kind, options: DIAGRAM_DEFAULTS }
  return mark.options ? { kind, options: null } : { kind }
}

export function RequestRow({ mark, number, selection }) {
  const { media, markerMode } = useMarksContext()
  const { kindsFor, kindOf } = useKinds()
  const [writing, setWriting] = useState(null)
  const [needNote, setNeedNote] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const kind = needNote ? 'note' : mark.kind
  const label = kindOf(kind, mark.marker)?.label ?? kind
  const allowed = kindsFor(mark.target)
  const choices = [...allowed.filter((one) => one.id !== 'note'), ...allowed.filter((one) => one.id === 'note')].map(option)
  if (!choices.some((choice) => choice.value === kind)) choices.push({ value: kind, label })
  const target = targetOf(mark)
  const description = `${label} · ${target} · request ${number}`
  const note = writing ?? mark.note
  const missing = kind === 'note' && !note.trim()
  const options = mark.options ?? DIAGRAM_DEFAULTS
  const diagram = (change) => media.change(mark, { options: { ...options, ...change } })

  function changeKind(next) {
    const pending = next === 'note' && !note.trim()
    setNeedNote(pending)
    if (pending || next === mark.kind) return
    clearTimeout(timer.current)
    const details = note.trim() === mark.note ? {} : { note: note.trim() }
    media.change(mark, { ...requestType(mark, next), ...details })
    setWriting(null)
  }

  function save(value, done) {
    clearTimeout(timer.current)
    const trimmed = value.trim()
    if (!trimmed && kind === 'note') return
    if (needNote || trimmed !== mark.note) media.change(mark, { note: trimmed, ...(needNote && requestType(mark, 'note')) })
    setNeedNote(false)
    if (done) setWriting(null)
  }

  function write(value) {
    setWriting(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => save(value, false), 600)
  }

  return (
    <li className="mark-media__row" aria-label={description}>
      {selection}
      <div className="mark-media__edit">
        <Field label={`${number} · ${target}`}>
          <Select value={kind} options={choices} onChange={changeKind} disabled={mark.clearing} />
        </Field>
        <IconButton icon="close" label={`Clear ${description}`} loading={mark.clearing && mark.saving} onClick={() => media.clear(mark)} />
      </div>
      {mark.status === 'stale' && (
        <div>
          <Badge tone="warning">{staleWords(mark)}</Badge>
          <p className="mark-media__muted" dir="ltr">{mark.quote}</p>
        </div>
      )}
      {kind === 'diagram' && (
        <div className="mark-media__options">
          <Field label="Language">
            <Select value={options.language} options={languages} onChange={(language) => diagram({ language })} disabled={mark.clearing} />
          </Field>
          <Field label="Flow direction">
            <Select value={options.direction} options={directions} onChange={(direction) => diagram({ direction })} disabled={mark.clearing} />
          </Field>
        </div>
      )}
      <form onSubmit={(event) => { event.preventDefault(); save(note, true) }} onBlur={() => save(note, true)}>
        <Input value={note} onChange={write} disabled={mark.clearing} maxLength={1000} placeholder={HELP[kind] ?? 'Optional note'} ariaLabel={`Note for ${description}`} />
        {missing && <p className="mark-media__muted" role="status">Write a note or clear the request.</p>}
      </form>
      {markerMode?.catalog?.ready && <RequestMarker {...{ description, mark, note, media, setNeedNote }} />}
      {mark.failed && (
        <>
          <p className="mark-media__muted" role="alert">{mark.failed}</p>
          <Button size="sm" icon="sync" onClick={() => media.retry(mark)}>{mark.clearing ? 'Retry clearing' : 'Retry saving'}</Button>
        </>
      )}
    </li>
  )
}

export default function MediaReview({ marks, number }) {
  const { media, posts = [] } = useMarksContext()
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const count = marks.length
  const open = count > 0 && expanded
  const failed = marks.find((mark) => mark.failed)
  const hasImages = posts.find((post) => post.id === marks[0]?.post_id)?.images?.length > 0
  const title = `${count} ${count === 1 ? 'request' : 'requests'}`
  const where = number ? ` on post ${number}` : ''
  return (
    <div>
      <div className="mark-media__review">
        <div className="mark-media__muted" role="status">
          {failed && !open
            ? <Button size="sm" icon="sync" onClick={() => media.retry(failed)}>{failed.clearing ? 'Retry clearing' : 'Retry saving'}</Button>
            : failed ? 'Changes not saved' : hint(marks, hasImages)}
        </div>
        <Button size="sm" variant="ghost" icon="rules" expanded={open} controls={id} ariaLabel={`${open ? 'Hide' : 'Review'} ${title}${where}`} disabled={!count} onClick={() => setExpanded(!open)}>
          {title}
        </Button>
      </div>
      <ul id={id} className="post-marks" hidden={!open}>
        {open && marks.map((mark, index) => <RequestRow key={mark.id} mark={mark} number={index + 1} />)}
      </ul>
    </div>
  )
}
