import { useState } from 'react'
import Dialog from '../ui/Dialog'
import Field from '../ui/Field'
import Input from '../ui/Input'
import Stack from '../ui/Stack'
import SwatchPicker from '../ui/SwatchPicker'
import { MARK_KINDS, markKindOf } from '../utils/markKinds'
import './MarkDialog.css'

const OPTIONS = MARK_KINDS.map((kind) => ({ value: kind.id, label: kind.label }))
const MAX_NOTE = 1000

/**
 * The mark dialog (docs/plans/draft-marks.md 3.6): the quote, a one-line note, the colour. Rendered only while it is open (the parent
 * mounts it), so its fields start from `mark` each time. `mark`: `{ quote, kind, note }`. `saved` is false for a mark that does not
 * exist yet (a new note mark): Save then creates it, Cancel leaves nothing, and the note field has the focus so the phone keyboard opens in
 * the same tap. For a saved mark Save has the focus (the keyboard would cover the sheet) and "Remove mark" shows.
 * `onSave({ kind, note })` and `onRemove()` answer when the server has: true closes the dialog (the parent unmounts it), false keeps it.
 */
export default function MarkDialog({ mark, saved, onSave, onRemove, onClose }) {
  const [kind, setKind] = useState(mark.kind)
  const [note, setNote] = useState(mark.note ?? '')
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
  const save = () => (needsNote ? undefined : run('save', () => onSave({ kind, note: note.trim() })))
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
        {mark.quote}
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
    </Dialog>
  )
}
