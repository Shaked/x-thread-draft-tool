import { useEffect, useRef, useState } from 'react'
import { useToast } from '../ui/Toast'
import { copyImage, copyPost, copyText } from './clipboard.js'

// A copy action with a "Copied" state for two seconds. A failure shows a danger toast, never a silent no-op (#662).
export function useCopied(action, toast) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const run = async () => {
    try {
      await action()
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      toast({ message: err?.message ? `Could not copy: ${err.message}` : 'Could not copy', tone: 'danger' })
    }
  }
  return [copied, run]
}

// The three copy actions of one post: [copied, run] for the post, its embed link and the shown image.
export function usePostCopy(post, imageIndex) {
  const toast = useToast()
  const img = post?.images?.[imageIndex]
  return {
    empty: !post?.text && !post?.embeddedTweet && !post?.images?.length,
    post: useCopied(() => copyPost(post), toast),
    link: useCopied(() => copyText(post?.embeddedTweet), toast),
    image: useCopied(() => copyImage(typeof img === 'string' ? img : img?.url), toast)
  }
}
