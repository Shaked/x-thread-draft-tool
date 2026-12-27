import { useEffect, useRef, useState } from 'react'
import Button from '../ui/Button'
import Dialog from '../ui/Dialog'
import Field from '../ui/Field'
import Inline from '../ui/Inline'
import Input from '../ui/Input'
import Stack from '../ui/Stack'
import SwatchPicker from '../ui/SwatchPicker'
import { swatchOptions } from '../utils/markKinds'
import { useKinds } from '../utils/customKinds'
import { quoteAround, withoutWord } from '../utils/markStroke'
import { wordsOf } from '../utils/markWords'
import MediaMarkDialog from './MediaMarkDialog'
import './MarkDialog.css'

const MAX_NOTE = 1000
// A mark is at most this long (the column check of 026_draft_marks.sql and the route limit), as in src/utils/markTap.js.
const MAX_LENGTH = 1000
// The route's limit of marks on a draft; it counts every row, whatever its status (server/routes/marks.js).
const MAX_MARKS = 100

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

// "Remove word" (docs/plans/draft-marks-brush.md 3.7), for a mark opened by a tap on a word with the brush on: what removing the word does to the
// mark's range (`withoutWord`), the quote with the word in bold (`quoteAround`), and the action. `null` when the dialog has no tapped word, the mark
// is new, its text is not known, or the word is all the mark holds.
function wordRemoval({ saved, text, range, word }) {
  if (!saved || typeof text !== 'string' || !word) return null
  const removal = withoutWord(text, range, word)
  return removal.type === 'trim' || removal.type === 'split' ? { removal, pieces: quoteAround(text, range, word) } : null
}

// The dialog action, as a list of one or none. It is disabled where Save is (a "My note" mark with no note), and a split also needs room for
// one more mark (100 on the draft); a trim never does.
function removeWordAction(shown, { loading, needsNote, atLimit, onClick }) {
  if (!shown) return []
  const full = atLimit && shown.removal.type === 'split'
  const disabledReason = needsNote ? 'Write a note first' : full ? 'At the limit of 100 marks' : undefined
  return [{ label: 'Remove word', ariaLabel: `Remove word: ${shown.pieces.word}`, loading, disabledReason, onClick }]
}

// The quote, with the tapped word in bold and "… " before it when the quote was cut to bring the word forward.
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

/**
 * The mark dialog (docs/plans/draft-marks.md 3.6): the quote, a one-line note, the colour and the word buttons. Rendered only while it is
 * open (the parent mounts it), so its fields start from `mark` each time. `mark`: `{ quote, kind, note, start, end }`. `saved` is false for a
 * mark that does not exist yet (a new note mark): Save then creates it, Cancel leaves nothing, and the note field has the focus so the phone
 * keyboard opens in the same tap. For a saved mark Save has the focus (the keyboard would cover the sheet) and "Remove mark" shows.
 * `text` is the text of the mark's post: with it, "Add word before" and "Add word after" grow the mark by one word, and the new range goes
 * with Save. Without it (the mark's post was removed, or its text changed) the word buttons do not show.
 * `onSave({ kind, note })`, with `start`, `end` and `quote` only after a word button grew the mark, and `onRemove()` answer when the server has.
 * `word` (`{ start, end }`, with `text`) is the word a tap opened the mark on, with the brush on (3.6): the quote shows it in bold, and a saved mark
 * that holds more than that word gets "Remove word", which sends `onRemoveWord({ kind, note, removal })` (`removal` is what `withoutWord` answered:
 * a trim or a split, with what else the dialog holds, as Save does). `atLimit` says the draft has 100 marks, so a split cannot be saved.
 */
export default function MarkDialog({ mark, saved, text, word, atLimit = false, onSave, onRemove, onRemoveWord, onClose }) {
  const { kindOf, kindsFor } = useKinds()
  const [kind, setKind] = useState(mark.kind)
  const [note, setNote] = useState(mark.note ?? '')
  const chosen = kindOf(kind)
  // What the word buttons made, with the mark's range it grew from. A live update that moves the mark (text added before it) makes it
  // count for nothing: the dialog then shows and sends the mark as it is now, and the buttons start again from there.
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

  return (
    <Dialog open onClose={onClose} title="Mark" actions={actions}>
      <Quote pieces={shown?.pieces} quote={quote} />
      <form onSubmit={submit}>
        <Field label="Note" help="What should change here?">
          <Input value={note} onChange={setNote} maxLength={MAX_NOTE} />
        </Field>
      </form>
      <Stack gap={2}>
        <SwatchPicker legend="Mark colour" value={kind} options={swatchOptions(kindsFor('text'))} onChange={setKind} />
        <p className="mark-dialog__kind" dir="auto">
          {chosen?.custom && chosen.en ? `${chosen.label}: ${chosen.en}` : chosen?.label}
        </p>
      </Stack>
      {growable && <WordButtons text={text} range={range} onGrow={grow} />}
    </Dialog>
  )
}

// The text the word buttons work on: the post's text, only while the mark is found in it (a stale or gone mark has none).
const textFor = (mark, posts) => (['ok', 'moved', undefined].includes(mark.status) ? posts.find((post) => post.id === mark.post_id)?.text : undefined)

/**
 * The one mark dialog of the draft screen, drawn by `MarksProvider` (src/utils/marksContext.js), so a tap in mark mode and a row of a marks
 * list in either mode open the same dialog. `dialog` is `{ id, snapshot }` for a mark that exists or `{ fresh }` for a note mark that Save
 * creates, or a mark on an image, the embedded post or a whole post (`{ post_id, target, image, quote, kind }`, shown by `MediaMarkDialog`). `store` is the marks context. A mark a poll drops while the dialog is open (an AI app cleared it) keeps the dialog and what was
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
  // The server answered: close, but only this dialog. One closed meanwhile (Cancel, Escape) is gone, and the next one stays open.
  const done = (result) => open.current && (result.ok || result.status === 404) && onClose()
  const saved = Boolean(dialog.id)
  const current = dialog.fresh ?? store.marks.find((mark) => mark.id === store.resolveId(dialog.id)) ?? dialog.snapshot
  if (!current) return null
  // A mark on an image, the embedded post or a whole post (docs/plans/mark-media.md 3.2) has its own dialog: no words to grow or remove.
  const media = (current.target ?? 'text') !== 'text'

  async function save({ kind, note, ...range }) {
    if (!saved) {
      if (media) {
        const { post_id: postId, target, image } = dialog.fresh
        const spec = { post_id: postId, target, ...(target === 'image' && { image }), kind, note, ...(kind === 'diagram' && { options: range.options }) }
        done(await store.createNow(spec, { cancelled: () => !open.current, keepServerWords: true }))
        return
      }
      const result = await store.createNow({ ...dialog.fresh, ...range, kind, note }, { cancelled: () => !open.current })
      done(result)
      return
    }
    const { options, ...rest } = range
    const optionsChanged = media && kind === 'diagram' && JSON.stringify(options) !== JSON.stringify(current.options ?? null)
    const patch = { ...(kind !== current.kind && { kind }), ...(note !== (current.note ?? '') && { note }), ...(optionsChanged && { options }), ...(!media && rest) }
    if (Object.keys(patch).length === 0) return onClose()
    // A new range is checked against the saved text: in edit mode the pending edits are saved first.
    if ('start' in range) await store.flush()
    done(await store.update(dialog.id, patch))
  }

  async function remove() {
    done(await store.remove(dialog.id))
  }

  // "Remove word" (brush plan 3.7): what Save would send, with the word taken out of the range. A trim is one PATCH. A split first creates the right
  // part (a refused POST changes nothing), then shortens this mark to the left part; if that PATCH fails the right part is cleared again, with no
  // toast of its own (the PATCH's failure toast shows).
  async function removeWord({ kind, note, removal }) {
    const text = textFor(current, posts)
    const part = ({ start, end }) => ({ start, end, quote: text.slice(start, end) })
    const changes = { ...(kind !== current.kind && { kind }), ...(note !== (current.note ?? '') && { note }) }
    let result
    if (removal.type === 'trim') {
      await store.flush()
      result = await store.update(dialog.id, { ...changes, ...part(removal) })
    } else {
      const right = await store.createNow({ post_id: current.post_id, ...part(removal.right), kind, note }, { cancelled: () => !open.current, keepServerWords: true })
      if (!right.ok) return
      result = await store.update(dialog.id, { ...changes, ...part(removal.left) })
      if (!result.ok) await store.clearQuietly(right.mark.id)
    }
    if (result.ok) store.notify('Word removed', 'neutral')
    done(result)
  }

  // Only while the mark is where it was when the word was tapped (a live update that moved it hides the button and the bold word).
  const moved = !dialog.at || dialog.at.start !== current.start || dialog.at.end !== current.end
  if (media) return <MediaMarkDialog key={dialog.id ?? 'fresh'} mark={current} saved={saved} onSave={save} onRemove={remove} onClose={onClose} />
  const props = { mark: current, saved, text: textFor(current, posts), onSave: save, onRemove: remove, onClose }
  return (
    <MarkDialog
      key={dialog.id ?? 'fresh'}
      {...props}
      word={moved ? undefined : dialog.word}
      atLimit={store.marks.length >= MAX_MARKS}
      onRemoveWord={removeWord}
    />
  )
}
