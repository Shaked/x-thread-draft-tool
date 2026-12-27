import { useRef } from 'react'
import Card from '../ui/Card'
import Stack from '../ui/Stack'
import { applyOutcome, strokeOutcome } from '../utils/markStroke'
import { tapOutcome } from '../utils/markTap'
import { useBrush } from '../utils/useBrush'
import { useMarksContext } from '../utils/marksContext'
import MarkedText from './MarkedText'
import { MarkWordsButton } from './MarkToolbar'
import MarkMedia from './MarkMedia'
import PostMarks, { RemovedPostMarks } from './PostMarks'
import './MarkView.css'

// Only marks on words that can be found in the text are drawn and tapped. A stale one, and a mark on an image, the embedded post or the whole
// post, show in the marks list only.
const drawn = (marks) => marks.filter((mark) => (mark.target ?? 'text') === 'text' && (mark.status === 'ok' || mark.status === 'moved'))

/**
 * Mark mode (docs/plans/draft-marks.md 3.2, 3.3, 3.5): the thread as read-only post cards, in place of the editor. Each card has the post
 * number, the text with its marks and the post's marks list; the marks of removed posts follow the last card. No textarea, drag handle, post
 * toolbar; the images and the embedded post show only with `media`.
 * One click handler reads the tapped word from `data-start` and `data-end` (event delegation): `tapOutcome` says what the tap does with the
 * chosen `kind`. The marks come from the marks context. A tap on a mark, or a new note, opens the mark dialog that the context draws.
 * With `brush` (the flag `mark_brush`, docs/plans/draft-marks-brush.md 3.2 to 3.5) a sideways stroke marks the words it crosses: `useBrush` follows the
 * finger, the post being stroked is drawn with the stroke's outcome already applied to its marks (so nothing changes when the finger lifts), and the
 * lift writes that outcome: a new mark, a join, or nothing.
 * With `media` (the flag `mark_media`, docs/plans/mark-media.md 3.1) each card also shows the post's images and embedded post, each one a control
 * that marks it, and "Add request" for what the post lacks.
 */
export default function MarkView({ posts, kind, brush = false, media = false }) {
  const store = useMarksContext()
  const shown = drawn(store.marks)
  const root = useRef(null)
  const stroke = useBrush({ enabled: brush, rootRef: root, posts, onLift: lift })

  // The marks of one post as they are drawn: with a stroke running on it, as they will be after the lift.
  function marksOf(post) {
    const marks = shown.filter((mark) => mark.post_id === post.id)
    if (stroke?.postId !== post.id) return marks
    return applyOutcome(marks, strokeOutcome({ text: post.text, marks, range: stroke.range, kind }), kind)
  }

  // The finger lifted: the outcome against the marks shown now. A new "My note" mark opens the dialog (nothing is saved before Save), as a tap does.
  function lift({ postId, range }) {
    const post = posts.find((candidate) => candidate.id === postId)
    if (!post) return
    const outcome = strokeOutcome({ text: post.text, marks: shown.filter((mark) => mark.post_id === postId), range, kind })
    if (outcome.type === 'merge') {
      store.merge(outcome.id, { start: outcome.start, end: outcome.end, quote: post.text.slice(outcome.start, outcome.end) }, outcome.absorb)
    } else if (outcome.type === 'create') act(post, outcome)
  }

  // A tap on a marked word opens its dialog; with the brush on it says which word was tapped, for "Remove word" (3.6).
  function act(post, outcome, word) {
    const range = { start: outcome.start, end: outcome.end, quote: post.text.slice(outcome.start, outcome.end) }
    if (outcome.type === 'open') store.openMark(outcome.id, ...(brush ? [{ word }] : []))
    else if (outcome.type === 'grow') store.grow(outcome.id, range)
    else if (kind === 'note') store.openNew({ ...range, post_id: post.id, kind, note: '' })
    else store.create({ ...range, post_id: post.id, kind })
  }

  function onTap(event) {
    const spot = event.target.closest?.('[data-start]')
    const post = posts.find((candidate) => candidate.id === spot?.closest('[data-post]')?.dataset.post)
    if (!post) return
    const word = { start: Number(spot.dataset.start), end: Number(spot.dataset.end) }
    const outcome = tapOutcome({ text: post.text, marks: shown.filter((mark) => mark.post_id === post.id), word, kind })
    if (outcome.type !== 'none') act(post, outcome, word)
  }

  return (
    // The words are the controls (taps on text); each mark also opens from its list under the post, the keyboard and screen-reader path.
    <div ref={root} className="mark-view" onClick={onTap}>
      <Stack gap={4}>
        <Stack gap={4} as="ol">
          {posts.map((post, index) => (
            <li key={post.id} className="mark-view__post" data-post={post.id}>
              <Card>
                <Stack gap={2}>
                  <bdi className="mark-view__number">
                    {index + 1}/{posts.length}
                  </bdi>
                  <MarkedText text={post.text} marks={marksOf(post)} brush={brush} />
                  {media && <MarkMedia post={post} index={index} />}
                  <PostMarks postId={post.id} />
                </Stack>
              </Card>
            </li>
          ))}
        </Stack>
        <RemovedPostMarks />
      </Stack>
    </div>
  )
}

/**
 * What the editor shows under the banners (3.1, 3.2). Mark mode: `MarkView` in place of the Lock row and the composer. Edit mode: the tools row
 * ("Mark words" while mark features are available, then `lockButton`: "Check rules" and the Lock button, which is last), then the composer (`children`, each post with its marks list),
 * then the marks of removed posts (3.5). `mode` is what `useMarkMode` answers.
 */
export function ModeBody({ mode, posts, swapping, conflict, lockButton, children }) {
  if (mode.markMode) return <MarkView posts={posts} kind={mode.kind} brush={mode.brush} media={mode.media} />
  return (
    <>
      <div className="editor-tools">
        {mode.available && <MarkWordsButton onClick={mode.enter} loading={mode.entering} disabled={swapping} conflict={conflict} />}
        {lockButton}
      </div>
      {children}
      <RemovedPostMarks />
    </>
  )
}
