import { useEffect, useRef, useState } from 'react'
import Button from '../ui/Button'
import Dialog from '../ui/Dialog'
import Field from '../ui/Field'
import Inline from '../ui/Inline'
import Input from '../ui/Input'
import Stack from '../ui/Stack'
import SwatchPicker from '../ui/SwatchPicker'
import { MARK_KINDS, markKindOf } from '../utils/markKinds'
import { wordsOf } from '../utils/markWords'
import './MarkDialog.css'

const OPTIONS = MARK_KINDS.map((kind) => ({ value: kind.id, label: kind.label }))
const MAX_NOTE = 1000
// A mark is at most this long (the column check of 026_draft_marks.sql and the route limit), as in src/utils/markTap.js.
const MAX_LENGTH = 1000

// The range one word longer on one side (3.6): the word before the mark's start, or after its end. A mark that starts or ends inside a word
// (edit mode marks characters) takes the rest of that word first. `null` at the start or end of the post; `{ tooLong }` past the limit.
function widened(text, range, side) {
  const words = wordsOf(text)
  const word = side === 'before' ? words.filter((candidate) => candidate.start < range.start).at(-1) : words.find((candidate) => candidate.end > range.end)
  if (!word) return null
  const next = side === 'before' ? { start: word.start, end: range.end } : { start: range.start, end: word.end }
  return next.end - next.start > MAX_LENGTH ? { tooLong: true } : next
}

// "Add word before" and "Add word after", one row, both secondary and small. Disabled at the ends of the post, with the reason.
function WordButtons({ text, range, onGrow }) {
  const buttons = [
    { side: 'before', label: 'Add word before', end: 'Start of the post' },
    { side: 'after', label: 'Add word after', end: 'End of the post' }
  ]
  return (
    <Inline gap={2}>
      {buttons.map(({ side, label, end }) => {
        const next = widened(text, range, side)
        const reason = !next ? end : next.tooLong ? 'At the length limit' : undefined
        return (
          <Button key={side} size="sm" disabledReason={reason} onClick={() => onGrow(next)}>
            {label}
          </Button>
        )
      })}
    </Inline>
  )
}

/**
 * The mark dialog (docs/plans/draft-marks.md 3.6): the quote, a one-line note, the colour and the word buttons. Rendered only while it is
 * open (the parent mounts it), so its fields start from `mark` each time. `mark`: `{ quote, kind, note, start, end }`. `saved` is false for a
 * mark that does not exist yet (a new note mark): Save then creates it, Cancel leaves nothing, and the note field has the focus so the phone
 * keyboard opens in the same tap. For a saved mark Save has the focus (the keyboard would cover the sheet) and "Remove mark" shows.
 * `text` is the text of the mark's post: with it, "Add word before" and "Add word after" grow the mark by one word, and the new range goes
 * with Save. Without it (the mark's post was removed, or its text changed) the word buttons do not show.
 * `onSave({ kind, note })`, with `start`, `end` and `quote` when the range changed, and `onRemove()` answer when the server has.
 */
export default function MarkDialog({ mark, saved, text, onSave, onRemove, onClose }) {
  const [kind, setKind] = useState(mark.kind)
  const [note, setNote] = useState(mark.note ?? '')
  const [range, setRange] = useState({ start: mark.start, end: mark.end })
  const [busy, setBusy] = useState(null)
  const needsNote = kind === 'note' && note.trim() === ''
  const growable = typeof text === 'string' && Number.isInteger(range.start) && Number.isInteger(range.end)
  const moved = growable && (range.start !== mark.start || range.end !== mark.end)
  const quote = moved ? text.slice(range.start, range.end) : mark.quote

  async function run(name, job) {
    if (busy) return
    setBusy(name)
    try {
      await job()
    } finally {
      setBusy(null)
    }
  }
  const save = () => (needsNote ? undefined : run('save', () => onSave({ kind, note: note.trim(), ...(moved && { ...range, quote }) })))
  const submit = (event) => {
    event.preventDefault()
    save()
  }

  const actions = [
    ...(saved ? [{ label: 'Remove mark', variant: 'danger-quiet', loading: busy === 'remove', onClick: () => run('remove', onRemove) }] : []),
    { label: 'Cancel', onClick: onClose },
    { label: 'Save', variant: 'primary', autoFocus: saved, loading: busy === 'save', disabledReason: needsNote ? 'Write a note first' : undefined, onClick: save }
  ]

  return (
    <Dialog open onClose={onClose} title="Mark" actions={actions}>
      <blockquote className="mark-dialog__quote" dir="auto">
        {quote}
      </blockquote>
      <form onSubmit={submit}>
        <Field label="Note" help="What should change here?">
          <Input value={note} onChange={setNote} maxLength={MAX_NOTE} />
        </Field>
      </form>
      <Stack gap={2}>
        <SwatchPicker legend="Mark colour" value={kind} options={OPTIONS} onChange={setKind} />
        <p className="mark-dialog__kind">{markKindOf(kind)?.label}</p>
      </Stack>
      {growable && <WordButtons text={text} range={range} onGrow={setRange} />}
    </Dialog>
  )
}

// The text the word buttons work on: the post's text, only while the mark is found in it (a stale or gone mark has none).
const textFor = (mark, posts) => (['ok', 'moved', undefined].includes(mark.status) ? posts.find((post) => post.id === mark.post_id)?.text : undefined)

/**
 * The one mark dialog of the draft screen, drawn by `MarksProvider` (src/utils/marksContext.js), so a tap in mark mode and a row of a marks
 * list in either mode open the same dialog. `dialog` is `{ id, snapshot }` for a mark that exists or `{ fresh }` for a note mark that Save
 * creates. `store` is the marks context. A mark a poll drops while the dialog is open (an AI app cleared it) keeps the dialog and what was
 * typed; its Save then answers "This mark was already cleared." A new mark that is cancelled while its Save is on the way is not kept.
 */
export function MarkDialogHost({ store, dialog, posts, onClose }) {
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const saved = Boolean(dialog.id)
  const current = dialog.fresh ?? store.marks.find((mark) => mark.id === store.resolveId(dialog.id)) ?? dialog.snapshot
  if (!current) return null

  async function save({ kind, note, ...range }) {
    if (!saved) {
      const result = await store.createNow({ ...dialog.fresh, ...range, kind, note }, { cancelled: () => !open.current })
      if (result.ok || result.status === 404) onClose()
      return
    }
    const patch = { ...(kind !== current.kind && { kind }), ...(note !== (current.note ?? '') && { note }), ...range }
    if (Object.keys(patch).length === 0) return onClose()
    // A new range is checked against the saved text: in edit mode the pending edits are saved first.
    if ('start' in range) await store.flush()
    const result = await store.update(dialog.id, patch)
    if (result.ok || result.status === 404) onClose()
  }

  async function remove() {
    const result = await store.remove(dialog.id)
    if (result.ok || result.status === 404) onClose()
  }

  return <MarkDialog key={dialog.id ?? 'fresh'} mark={current} saved={saved} text={textFor(current, posts)} onSave={save} onRemove={remove} onClose={onClose} />
}
