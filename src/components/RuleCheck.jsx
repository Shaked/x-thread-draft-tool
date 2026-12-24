import { lazy, Suspense, useEffect, useState } from 'react'
import Button from '../ui/Button'
import Dialog from '../ui/Dialog'
import LoadBoundary from '../ui/LoadBoundary'
import Skeleton from '../ui/Skeleton'
import { hasWritingRules, useCurrentUser } from '../utils/currentUser'

const RuleCheckPanel = lazy(() => import('./RuleCheckPanel'))

/** Goes to a post of the editor: its text gets the focus, with the words selected when the row names some. */
function showPlace({ index, range }) {
  const box = document.querySelectorAll('.thread-post')[index]?.querySelector('textarea')
  if (!box) return
  box.focus({ preventScroll: true })
  if (range) box.setSelectionRange(...range)
  box.scrollIntoView({ block: 'center' })
}

/**
 * "Check rules" beside the Lock button (#1053 Task 7), while the flag `writing_rules` is on: a panel with what breaks the user's writing
 * rules. `off`: not shown. `flush()` saves pending edits first (true, or anything else: not saved).
 */
export default function RuleCheck({ draftId, posts, locked, off, disabled, conflict, flush }) {
  const on = hasWritingRules(useCurrentUser())
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState(null)
  // After the dialog has closed and given the focus back.
  useEffect(() => {
    if (place) showPlace(place)
  }, [place])
  if (!on || off) return null

  const close = () => setOpen(false)
  const goTo = (next) => {
    setOpen(false)
    setPlace({ ...next })
  }
  return (
    <>
      <Button size="sm" haspopup="dialog" disabled={disabled} disabledReason={conflict ? 'Resolve the conflict first' : undefined} onClick={() => setOpen(true)}>
        Check rules
      </Button>
      <Dialog open={open} onClose={close} title="Rule check" placement="sheet-end" actions={[{ label: 'Close', onClick: close }]}>
        <LoadBoundary>
          <Suspense fallback={<Skeleton lines={4} />}>
            <RuleCheckPanel draftId={draftId} posts={posts} locked={locked} flush={flush} onGo={goTo} />
          </Suspense>
        </LoadBoundary>
      </Dialog>
    </>
  )
}
