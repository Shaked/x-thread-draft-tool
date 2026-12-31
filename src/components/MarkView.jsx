import { useRef, useState } from 'react'
import ThreadOutline from './ThreadOutline'
import { useThreadHeader } from './usePostFocus'
import EditorSession from './EditorSession'
import Card from '../ui/Card'
import Stack from '../ui/Stack'
import { applyOutcome, strokeOutcome } from '../utils/markStroke'
import { tapOutcome } from '../utils/markTap'
import { useBrush } from '../utils/useBrush'
import { useMarksContext } from '../utils/marksContext'
import MarkedText from './MarkedText'
import MarkMedia from './MarkMedia'
import PostMarks, { MarkSummary, RemovedPostMarks } from './PostMarks'
import './MarkView.css'

const drawn = (marks) => marks.filter((mark) => (mark.target ?? 'text') === 'text' && (mark.status === 'ok' || mark.status === 'moved'))

export default function MarkView({ posts, kind, brush = false, media = false, onPostChange }) {
  const store = useMarksContext()
  const waiting = store.markerMode?.catalog?.loading || store.markerMode?.catalog?.failed || store.go?.preparing
  const shown = drawn(store.marks)
  const stage = useRef(null)
  const root = useRef(null)
  const [active, setActive] = useState(null)
  useThreadHeader(stage)
  const go = id => {
    const post = Array.from(root.current.querySelectorAll('[data-post]')).find(node => node.dataset.post === id)
    if (!post) return
    setActive(id)
    post.focus({ preventScroll: true })
    post.scrollIntoView({ block: 'start', behavior: 'instant' })
  }
  const stroke = useBrush({ enabled: brush && !waiting, rootRef: root, posts, onLift: lift })

  function marksOf(post) {
    const marks = shown.filter((mark) => mark.post_id === post.id)
    if (stroke?.postId !== post.id || store.undoPending?.(post.id)) return marks
    return applyOutcome(marks, strokeOutcome({ text: post.text, marks, range: stroke.range, kind }), kind)
  }

  function lift({ postId, range }) {
    const post = posts.find((candidate) => candidate.id === postId)
    if (!post || store.undoPending?.(postId)) return
    setActive(postId)
    if (store.placing) return placeMark(post, range)
    const outcome = strokeOutcome({ text: post.text, marks: shown.filter((mark) => mark.post_id === postId), range, kind })
    if (outcome.type === 'merge') {
      store.merge(outcome.id, { start: outcome.start, end: outcome.end, quote: post.text.slice(outcome.start, outcome.end) }, outcome.absorb)
    } else if (outcome.type === 'create') act(post, outcome)
  }

  async function placeMark(post, { start, end }) {
    const { id } = store.placing
    store.setPlacing(null)
    const result = await store.reopen(id, { post_id: post.id, start, end, quote: post.text.slice(start, end) })
    store.notify(result.ok ? 'Mark reopened' : result.message, result.ok ? 'neutral' : 'danger')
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
    if (!post || store.undoPending?.(post.id)) return
    setActive(post.id)
    const word = { start: Number(spot.dataset.start), end: Number(spot.dataset.end) }
    if (store.placing) return placeMark(post, word)
    const outcome = tapOutcome({ text: post.text, marks: shown.filter((mark) => mark.post_id === post.id), word, kind })
    if (outcome.type !== 'none') act(post, outcome, word)
  }

  return (
    <div className="mark-stage" ref={stage}>
      <div className="thread-layout">
        <div ref={root} className="mark-view" onClick={waiting ? undefined : onTap}>
          <Stack gap={4}>
            <Stack gap={4} as="ol">
              {posts.map((post, index) => (
                <li key={post.id} className="mark-view__post" data-post={post.id} aria-busy={store.undoPending?.(post.id)} tabIndex={-1}>
                  <Card>
                    <Stack gap={2}>
                      <MarkSummary postId={post.id} text={post.text} number={index + 1} total={posts.length} />
                      <MarkedText text={post.text} marks={marksOf(post)} brush={brush} />
                      {media && <MarkMedia post={post} index={index} onPostChange={onPostChange} />}
                      <PostMarks requestsOnly postId={post.id} media={media} number={index + 1} />
                    </Stack>
                  </Card>
                </li>
              ))}
            </Stack>
            <RemovedPostMarks />
          </Stack>
        </div>
        <div className="mark-side" data-marker-tools="">
          <ThreadOutline posts={posts} view={{ active, go }} />
        </div>
      </div>
    </div>
  )
}

export function ModeBody({ mode, posts, swapping, conflict, lockButton, frozen, onPostChange, children }) {
  return (
    <EditorSession
      mode={mode}
      reading={<MarkView posts={posts} kind={mode.kind} brush={mode.brush} media={mode.media} onPostChange={frozen ? undefined : onPostChange} />}
      swapping={swapping}
      lockButton={lockButton}
      conflict={conflict}
    >
      {children}
      <RemovedPostMarks />
    </EditorSession>
  )
}
