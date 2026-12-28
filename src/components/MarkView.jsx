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

const drawn = (marks) => marks.filter((mark) => (mark.target ?? 'text') === 'text' && (mark.status === 'ok' || mark.status === 'moved'))

export default function MarkView({ posts, kind, brush = false, media = false }) {
  const store = useMarksContext()
  const waiting = store.markerMode?.catalog?.loading || store.markerMode?.catalog?.failed
  const shown = drawn(store.marks)
  const root = useRef(null)
  const stroke = useBrush({ enabled: brush && !waiting, rootRef: root, posts, onLift: lift })

  function marksOf(post) {
    const marks = shown.filter((mark) => mark.post_id === post.id)
    if (stroke?.postId !== post.id) return marks
    return applyOutcome(marks, strokeOutcome({ text: post.text, marks, range: stroke.range, kind }), kind)
  }

  function lift({ postId, range }) {
    const post = posts.find((candidate) => candidate.id === postId)
    if (!post) return
    const outcome = strokeOutcome({ text: post.text, marks: shown.filter((mark) => mark.post_id === postId), range, kind })
    if (outcome.type === 'merge') {
      store.merge(outcome.id, { start: outcome.start, end: outcome.end, quote: post.text.slice(outcome.start, outcome.end) }, outcome.absorb)
    } else if (outcome.type === 'create') act(post, outcome)
  }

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
    <div ref={root} className="mark-view" onClick={waiting ? undefined : onTap}>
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
                  <PostMarks postId={post.id} media={media} number={index + 1} />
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
