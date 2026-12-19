import Card from '../ui/Card'
import Inline from '../ui/Inline'
import Stack from '../ui/Stack'
import MarkedText from './MarkedText'
import { MarkWordsButton } from './MarkToolbar'
import './MarkView.css'

/**
 * Mark mode (docs/plans/draft-marks.md 3.2): the thread as read-only post cards, in place of the editor. Each card has the post number and
 * the text with its marks. No textarea, drag handle, post toolbar, image or embed: this mode is about the words.
 * `marks`: [{ id, post_id, kind, start, end }], already anchored to the text (an empty list until Task 5). Taps do nothing yet.
 */
export default function MarkView({ posts, marks = [] }) {
  return (
    <div className="mark-view">
      <Stack gap={4} as="ol">
        {posts.map((post, index) => (
          <li key={post.id} className="mark-view__post">
            <Card>
              <Stack gap={2}>
                <bdi className="mark-view__number">
                  {index + 1}/{posts.length}
                </bdi>
                <MarkedText text={post.text} marks={marks.filter((mark) => mark.post_id === post.id)} />
              </Stack>
            </Card>
          </li>
        ))}
      </Stack>
    </div>
  )
}

/**
 * What the editor shows under the banners (3.1, 3.2). Mark mode: `MarkView` in place of the Lock row and the composer. Edit mode: the Lock row,
 * with "Mark words" beside the Lock button while mark features are available, then the composer (`children`). `mode` is what `useMarkMode` answers.
 */
export function ModeBody({ mode, posts, swapping, conflict, lockButton, children }) {
  if (mode.markMode) return <MarkView posts={posts} />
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
