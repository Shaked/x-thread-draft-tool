import { useState } from 'react'
import Dialog from '../ui/Dialog'
import Field from '../ui/Field'
import Input from '../ui/Input'
import SegmentedControl from '../ui/SegmentedControl'
import Select from '../ui/Select'
import Stack from '../ui/Stack'
import { displayImageUrl } from '../utils/image-src'
import { DIAGRAM_DEFAULTS, DIAGRAM_DIRECTIONS, DIAGRAM_LANGUAGES, kindsFor } from '../utils/markKinds'
import { useKinds } from '../utils/customKinds'
import './MarkMedia.css'

const MAX_NOTE = 1000

const TITLES = { image: 'Mark image', embed: 'Mark embedded post', post: 'Request' }
const GONE = { image: 'This image is no longer in the post.', embed: 'The embedded post changed or was removed.' }
const HELP = {
  note: 'What should change here?',
  diagram: 'Optional: what the diagram should show, step by step.',
  find_mine: 'Optional: what to look for.',
  add_image: 'Optional: what the image should show.',
  add_embed: 'Optional: which post, or what it should say.',
  remove: 'Optional: why.'
}
const MARKER_HELP = 'Optional: more about what to do.'
const LANGUAGES = DIAGRAM_LANGUAGES.map((one) => ({ value: one.id, label: one.label }))
const DIRECTIONS = DIAGRAM_DIRECTIONS.map((one) => ({ value: one.id, label: one.label }))

// The kinds a mark on `target` can take, as radio options (`kinds`: with the account's markers, from useKinds). A request lists "My note"
// last: the requests and the markers come first.
export function kindOptions(target, kinds = kindsFor(target)) {
  const ordered = target === 'post' ? [...kinds.filter((kind) => kind.id !== 'note'), ...kinds.filter((kind) => kind.id === 'note')] : kinds
  return ordered.map((kind) => ({ value: kind.id, label: kind.label }))
}

// What the mark points at: the image, the embedded post's link, or nothing for a whole post. A mark whose image or embed is gone says so.
function Place({ mark }) {
  if (mark.target === 'post') return null
  if (mark.status === 'stale') return <p className="mark-media__gone">{GONE[mark.target]}</p>
  if (mark.target === 'image') return <img className="mark-media__preview" src={displayImageUrl(mark.quote)} alt={mark.image_index ? `Image ${mark.image_index}` : 'The image'} />
  return (
    <p className="mark-media__link" dir="ltr">
      {mark.quote}
    </p>
  )
}

/**
 * The dialog of a mark on an image, the embedded post or a whole post (docs/plans/mark-media.md 3.2). `mark`: `{ target, kind, note, options,
 * quote, status, image_index }`. "What should the AI do?" picks the kind among those of the target; a diagram also takes its words' language
 * and its direction. The note is needed for "My note" only. `saved` is false for a new mark: Save creates it and Cancel leaves nothing.
 * `onSave({ kind, note, options })` (`options` null unless a diagram) and `onRemove()` answer when the server has.
 */
export default function MediaMarkDialog({ mark, saved, onSave, onRemove, onClose }) {
  const kinds = useKinds()
  const [kind, setKind] = useState(mark.kind)
  const [note, setNote] = useState(mark.note ?? '')
  const [options, setOptions] = useState({ ...DIAGRAM_DEFAULTS, ...mark.options })
  const [busy, setBusy] = useState(null)
  const needsNote = kind === 'note' && note.trim() === ''

  async function run(name, job) {
    if (busy) return
    setBusy(name)
    try {
      await job()
    } finally {
      setBusy(null)
    }
  }
  const save = () => (needsNote ? undefined : run('save', () => onSave({ kind, note: note.trim(), options: kind === 'diagram' ? options : null })))
  const submit = (event) => {
    event.preventDefault()
    save()
  }
  const actions = [
    ...(saved ? [{ label: 'Remove mark', variant: 'danger-quiet', loading: busy === 'remove', onClick: () => run('remove', onRemove) }] : []),
    { label: 'Cancel', onClick: onClose },
    { label: 'Save', variant: 'primary', loading: busy === 'save', disabledReason: needsNote ? 'Write a note first' : undefined, onClick: save }
  ]

  return (
    <Dialog open onClose={onClose} title={TITLES[mark.target]} actions={actions}>
      <Place mark={mark} />
      <SegmentedControl legend="What should the AI do?" orientation="column" value={kind} options={kindOptions(mark.target, kinds.kindsFor(mark.target))} onChange={setKind} />
      {kind === 'diagram' && (
        <Stack gap={3}>
          <SegmentedControl legend="Words in" value={options.language} options={LANGUAGES} onChange={(language) => setOptions({ ...options, language })} />
          <Field label="Flow direction">
            <Select value={options.direction} options={DIRECTIONS} onChange={(direction) => setOptions({ ...options, direction })} />
          </Field>
        </Stack>
      )}
      <form onSubmit={submit}>
        <Field label="Note" help={HELP[kind] ?? MARKER_HELP}>
          <Input value={note} onChange={setNote} maxLength={MAX_NOTE} />
        </Field>
      </form>
    </Dialog>
  )
}
