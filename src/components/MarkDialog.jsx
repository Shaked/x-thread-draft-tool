import { useEffect, useRef, useState } from 'react'
import Button from '../ui/Button'
import Dialog from '../ui/Dialog'
import MarkerPanel, { QuickMarker } from './MarkerPanel'
import Field from '../ui/Field'
import Inline from '../ui/Inline'
import Input from '../ui/Input'
import Stack from '../ui/Stack'
import SwatchPicker from '../ui/SwatchPicker'
import { isCustomKind, swatchOptions } from '../utils/markKinds'
import { useKinds } from '../utils/customKinds'
import { quoteAround, withoutWord } from '../utils/markStroke'
import { wordsOf } from '../utils/markWords'
import './MarkDialog.css'

const MAX_NOTE = 1000
const MAX_LENGTH = 1000
const MAX_MARKS = 100

function widened(text, range, side) {
  const words = wordsOf(text)
  const word = side === 'before' ? words.filter((candidate) => candidate.start < range.start).at(-1) : words.find((candidate) => candidate.end > range.end)
  if (!word) return null
  const next = side === 'before' ? { start: word.start, end: range.end } : { start: range.start, end: word.end }
  return next.end - next.start > MAX_LENGTH ? { tooLong: true } : next
}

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

function wordRemoval({ saved, text, range, word }) {
  if (!saved || typeof text !== 'string' || !word) return null
  const removal = withoutWord(text, range, word)
  return removal.type === 'trim' || removal.type === 'split' ? { removal, pieces: quoteAround(text, range, word) } : null
}

function removeWordAction(shown, { loading, needsNote, atLimit, onClick }) {
  if (!shown) return []
  const full = atLimit && shown.removal.type === 'split'
  const disabledReason = needsNote ? 'Write a note first' : full ? 'At the limit of 100 marks' : undefined
  return [{ label: 'Remove word', ariaLabel: `Remove word: ${shown.pieces.word}`, loading, disabledReason, onClick }]
}

function Quote({ pieces, quote }) {
  return (
    <blockquote className="mark-dialog__quote" dir="auto">
      {pieces ? (
        <>
          {pieces.cut && '… '}
          {pieces.before}
          <strong>{pieces.word}</strong>
          {pieces.after}
        </>
      ) : (
        quote
      )}
    </blockquote>
  )
}

function EditorView({ onApply, onClose, actions, fields, quote, note, range }) {
  const [adding, setAdding] = useState(false)
  if (!onApply) return <Dialog open onClose={onClose} title="Mark" actions={actions}>{fields}</Dialog>
  if (adding) return (
    <MarkerPanel ariaLabel="New marker" onClose={() => setAdding(false)}>
      <QuickMarker note={note} onApply={marker => onApply(marker, { ...range, quote }, note.trim())} onCancel={() => setAdding(false)}>
        <Quote quote={quote} />
      </QuickMarker>
    </MarkerPanel>
  )
  return (
    <MarkerPanel title="Mark" onClose={onClose}>
      {fields}
      <Inline gap={2}>
        <span data-add-marker=""><Button size="sm" icon="plus" onClick={() => setAdding(true)}>{note.trim() ? 'Save note as marker' : 'New marker'}</Button></span>
        {actions.map(({ label, autoFocus: _focus, ...action }) => <Button key={label} size="sm" {...action}>{label}</Button>)}
      </Inline>
    </MarkerPanel>
  )
}

function swatches(kinds, chosen) {
  if (chosen && !kinds.some(one => one.id === chosen.id)) kinds.push(chosen)
  return swatchOptions(kinds)
}

export default function MarkDialog({ mark, saved, text, word, atLimit = false, onApply, onSave, onRemove, onRemoveWord, onClose }) {
  const { kindOf, kindsFor } = useKinds()
  const [kind, setKind] = useState(mark.kind)
  const [note, setNote] = useState(mark.note ?? '')
  const chosen = kindOf(kind, mark.marker)
  const [growth, setGrowth] = useState(null)
  const [busy, setBusy] = useState(null)
  const needsNote = kind === 'note' && note.trim() === ''
  const grown = growth !== null && growth.from.start === mark.start && growth.from.end === mark.end
  const range = grown ? { start: growth.start, end: growth.end } : { start: mark.start, end: mark.end }
  const growable = typeof text === 'string' && Number.isInteger(range.start) && Number.isInteger(range.end)
  const moved = grown && growable
  const quote = moved ? text.slice(range.start, range.end) : mark.quote
  const shown = wordRemoval({ saved, text, range: growable ? range : null, word })
  const grow = (next) => setGrowth({ from: { start: mark.start, end: mark.end }, ...next })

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

  const removeWord = removeWordAction(shown, {
    loading: busy === 'removeWord',
    needsNote,
    atLimit,
    onClick: () => run('removeWord', () => onRemoveWord({ kind, note: note.trim(), removal: shown.removal }))
  })
  const actions = [
    ...(saved ? [{ label: 'Remove mark', variant: 'danger-quiet', loading: busy === 'remove', onClick: () => run('remove', onRemove) }] : []),
    ...removeWord,
    { label: 'Cancel', onClick: onClose },
    { label: 'Save', variant: 'primary', autoFocus: saved, loading: busy === 'save', disabledReason: needsNote ? 'Write a note first' : undefined, onClick: save }
  ]

  const fields = (
    <>
      <Quote pieces={shown?.pieces} quote={quote} />
      <form onSubmit={submit}>
        <Field label="Note" help="What should change here?">
          <Input value={note} onChange={setNote} maxLength={MAX_NOTE} />
        </Field>
      </form>
      <Stack gap={2}>
        <SwatchPicker legend="Mark colour" value={kind} options={swatches(kindsFor('text'), chosen)} onChange={setKind} />
        <p className="mark-dialog__kind" dir="auto">
          {chosen?.custom && chosen.en ? `${chosen.label}: ${chosen.en}` : chosen?.label}
        </p>
      </Stack>
      {growable && <WordButtons text={text} range={range} onGrow={grow} />}
    </>
  )
  return <EditorView {...{ onApply, onClose, actions, fields, quote, note, range }} />
}

const textFor = (mark, posts) => (['ok', 'moved', undefined].includes(mark.status) ? posts.find((post) => post.id === mark.post_id)?.text : undefined)

export function MarkDialogHost({ store, dialog, posts, onClose }) {
  const open = useRef(true)
  const [requestId] = useState(() => crypto.randomUUID())
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const done = (result) => open.current && (result.ok || result.status === 404) && onClose()
  const saved = Boolean(dialog.id)
  const current = dialog.fresh ?? store.marks.find((mark) => mark.id === store.resolveId(dialog.id)) ?? dialog.snapshot
  if (!current) return null

  async function save({ kind, note, ...range }) {
    if (!saved) {
      const result = await store.createNow({ ...dialog.fresh, ...range, kind, note }, { cancelled: () => !open.current })
      done(result)
      return
    }
    const patch = { ...(kind !== current.kind && { kind }), ...(note !== (current.note ?? '') && { note }), ...range }
    if (Object.keys(patch).length === 0) return onClose()
    if ('start' in range) await store.flush()
    done(await store.update(dialog.id, patch))
  }

  async function apply(marker, range, note) {
    const kind = marker.kind ?? marker.id
    const text = note === marker.ask && !saved ? '' : note
    const result = saved
      ? await store.update(dialog.id, { kind, note: text, ...(range.start === current.start && range.end === current.end ? {} : range) }, { inline: true })
      : await store.createNow({ ...dialog.fresh, ...range, kind, note: text, request_id: requestId }, { inline: true, cancelled: () => !open.current })
    if (!result.ok) throw new Error(result.message ?? 'Marker saved. Try applying it to these words again.')
    if (open.current) {
      store.markerMode.setKind(kind, marker)
      onClose()
    }
  }

  async function remove() {
    done(await store.remove(dialog.id))
  }

  async function removeWord({ kind, note, removal }) {
    const text = textFor(current, posts)
    const part = ({ start, end }) => ({ start, end, quote: text.slice(start, end) })
    const changes = { ...(kind !== current.kind && { kind }), ...(note !== (current.note ?? '') && { note }) }
    let result
    if (removal.type === 'trim') {
      await store.flush()
      result = await store.update(dialog.id, { ...changes, ...part(removal) })
    } else if (kind === current.kind && isCustomKind(kind)) {
      await store.flush()
      const { start, end } = dialog.word
      const expanded = part({ start: removal.left.start, end: removal.right.end })
      result = await store.update(dialog.id, { ...part(current), kind, note, split_word: { start, end, expanded } })
    } else {
      const right = await store.createNow({ post_id: current.post_id, ...part(removal.right), kind, note }, { cancelled: () => !open.current, keepServerWords: true })
      if (!right.ok) return
      result = await store.update(dialog.id, { ...changes, ...part(removal.left) })
      if (!result.ok) await store.clearQuietly(right.mark.id)
    }
    if (result.ok) store.notify('Word removed', 'neutral')
    done(result)
  }

  const moved = !dialog.at || dialog.at.start !== current.start || dialog.at.end !== current.end
  const props = { mark: current, saved, text: textFor(current, posts), onSave: save, onRemove: remove, onClose }
  return (
    <MarkDialog
      key={dialog.id ?? 'fresh'}
      {...props}
      onApply={store.markerMode?.catalog.ready ? apply : undefined}
      word={moved ? undefined : dialog.word}
      atLimit={store.marks.length >= MAX_MARKS}
      onRemoveWord={removeWord}
    />
  )
}
