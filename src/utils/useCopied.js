import { useEffect, useRef, useState } from 'react'
import { useToast } from '../ui/Toast'
import { copyImage } from './clipboard.js'

// A copy action with a "Copied" state for two seconds. A failure shows a danger toast, never a silent no-op (#662).
function useCopied(action, toast) {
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

// A copy that answers with a toast: "Copied ..." on success, a danger toast on failure (#679). Used by the post Copy menu.
export function useCopyToast() {
  const toast = useToast()
  return async (action, done) => {
    try {
      await action()
      toast({ message: done, tone: 'success' })
    } catch (err) {
      toast({ message: err?.message ? `Could not copy: ${err.message}` : 'Could not copy', tone: 'danger' })
    }
  }
}

// The copy action of the shown image (the carousel's Copy image button): [copied, run].
export function usePostCopy(post, imageIndex) {
  const toast = useToast()
  const img = post?.images?.[imageIndex]
  return {
    image: useCopied(() => copyImage(typeof img === 'string' ? img : img?.url), toast)
  }
}
