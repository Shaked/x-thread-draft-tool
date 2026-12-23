import { useEffect, useRef, useState } from 'react'
import { useToast } from '../ui/Toast'

const COPIED_MS = 2000

// Copy actions that share one "Copied" state: [copied, run]. run(key, action) copies, then `copied` is that key for two seconds.
// A failure shows a danger toast, never a silent no-op (#662), and run answers false.
export function useCopied() {
  const toast = useToast()
  const [copied, setCopied] = useState(null)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const run = async (key, action) => {
    try {
      await action()
    } catch (err) {
      toast({ message: err?.message ? `Could not copy: ${err.message}` : 'Could not copy', tone: 'danger' })
      return false
    }
    setCopied(key)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(null), COPIED_MS)
    return true
  }
  return [copied, run]
}
