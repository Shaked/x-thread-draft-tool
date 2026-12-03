import { useState } from 'react'
import { useParams } from 'react-router-dom'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import { isKeptLong, keepLong } from '../utils/longPostChoice.js'

// #719: shown once per post that goes over 280. It never blocks Save. Keep remembers the choice for the post;
// Shorten hides it and puts the cursor back in the text.
export default function LongPostNotice({ postId, over, locked = false, onShorten }) {
  const draftId = useParams().id
  const [kept, setKept] = useState(() => isKeptLong(postId, draftId))
  const [dismissed, setDismissed] = useState(false)
  if (!over || locked || kept || dismissed) return null
  return (
    <Banner
      tone="warning"
      title="Over 280"
      actions={
        <>
          <Button size="sm" onClick={() => { keepLong(postId, draftId); setKept(true) }}>Keep</Button>
          <Button size="sm" variant="ghost" onClick={() => { setDismissed(true); onShorten() }}>Shorten</Button>
        </>
      }
    >
      X shows this post with Show more, and only Premium accounts can post it. Keep it?
    </Banner>
  )
}
