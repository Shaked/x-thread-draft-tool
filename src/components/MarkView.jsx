import { useState } from 'react'
import Card from '../ui/Card'
import Inline from '../ui/Inline'
import Stack from '../ui/Stack'
import { tapOutcome } from '../utils/markTap'
import { useMarksContext } from '../utils/marksContext'
import MarkDialog from './MarkDialog'
import MarkedText from './MarkedText'
import { MarkWordsButton } from './MarkToolbar'
import './MarkView.css'

// Only marks that can be found in the text are drawn and tapped. A stale one shows in the marks list only (Task 6).
const drawn = (marks) => marks.filter((mark) => mark.status === 'ok' || mark.status === 'moved')

/**
 * Mark mode (docs/plans/draft-marks.md 3.2, 3.3): the thread as read-only post cards, in place of the editor. Each card has the post number and
 * the text with its marks. No textarea, drag handle, post toolbar, image or embed: this mode is about the words.
 * One click handler reads the tapped word from `data-start` and `data-end` (event delegation): `tapOutcome` says what the tap does with the
 * chosen `kind`. The marks come from the marks context. A tap on a mark, or a new note, opens `MarkDialog`.
 */
export default function MarkView({ posts, kind }) {
  const store = useMarksContext()
  // `{ id }` for a mark that exists, `{ fresh }` for a note mark that is created by Save.
  const [dialog, setDialog] = useState(null)
  const shown = drawn(store.marks)

  function act(post, outcome) {
    const range = { start: outcome.start, end: outcome.end, quote: post.text.slice(outcome.start, outcome.end) }
    if (outcome.type === 'open') setDialog({ id: outcome.id })
    else if (outcome.type === 'grow') store.grow(outcome.id, range)
    else if (kind === 'note') setDialog({ fresh: { ...range, post_id: post.id, kind, note: '' } })
    else store.create({ ...range, post_id: post.id, kind })
  }

  function onTap(event) {
    const spot = event.target.closest?.('[data-start]')
    const post = posts.find((candidate) => candidate.id === spot?.closest('[data-post]')?.dataset.post)
    if (!post) return
    const word = { start: Number(spot.dataset.start), end: Number(spot.dataset.end) }
    const outcome = tapOutcome({ text: post.text, marks: shown.filter((mark) => mark.post_id === post.id), word, kind })
    if (outcome.type !== 'none') act(post, outcome)
  }

  const close = () => setDialog(null)
  const openId = dialog?.id && store.resolveId(dialog.id)
  const current = dialog?.fresh ?? store.marks.find((mark) => mark.id === openId)
  const saved = Boolean(dialog?.id)

  async function save({ kind: nextKind, note }) {
    const patch = { ...(nextKind !== current.kind && { kind: nextKind }), ...(note !== (current.note ?? '') && { note }) }
    const result = saved
      ? Object.keys(patch).length > 0 && (await store.update(dialog.id, patch))
      : await store.createNow({ ...dialog.fresh, kind: nextKind, note })
    if (!result || result.ok || result.status === 404) close()
  }

  async function remove() {
    const result = await store.remove(dialog.id)
    if (result.ok || result.status === 404) close()
  }

  return (
    // The words are the controls (taps on text); each mark also opens from its list under the post (Task 6), the keyboard and screen-reader path.
    <div className="mark-view" onClick={onTap}>
      <Stack gap={4} as="ol">
        {posts.map((post, index) => (
          <li key={post.id} className="mark-view__post" data-post={post.id}>
            <Card>
              <Stack gap={2}>
                <bdi className="mark-view__number">
                  {index + 1}/{posts.length}
                </bdi>
                <MarkedText text={post.text} marks={shown.filter((mark) => mark.post_id === post.id)} />
              </Stack>
            </Card>
          </li>
        ))}
      </Stack>
      {dialog && current && (
        <MarkDialog key={dialog.id ?? 'fresh'} mark={current} saved={saved} onSave={save} onRemove={remove} onClose={close} />
      )}
    </div>
  )
}

/**
 * What the editor shows under the banners (3.1, 3.2). Mark mode: `MarkView` in place of the Lock row and the composer. Edit mode: the Lock row,
 * with "Mark words" beside the Lock button while mark features are available, then the composer (`children`). `mode` is what `useMarkMode` answers.
 */
export function ModeBody({ mode, posts, swapping, conflict, lockButton, children }) {
  if (mode.markMode) return <MarkView posts={posts} kind={mode.kind} />
  return (
    <>
      <Inline gap={2}>
        {lockButton}
        {mode.available && <MarkWordsButton onClick={mode.enter} loading={mode.entering} disabled={swapping} conflict={conflict} />}
      </Inline>
      {children}
    </>
  )
}
