import { useEffect, useRef, useState } from 'react'
import Button from '../ui/Button'
import { useToast } from '../ui/Toast'

const COPIED_MS = 2000

// A Copy button (#662): runs `onCopy`, says "✓ Copied" for two seconds, and shows a toast when the copy fails.
export default function CopyButton({ onCopy, label = 'Copy', ariaLabel, title, failMessage, variant = 'secondary', disabled }) {
  const toast = useToast()
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const handleClick = async () => {
    try {
      await onCopy()
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), COPIED_MS)
    } catch (err) {
      console.error('Copy failed:', err)
      toast({ message: failMessage || 'Could not copy. Try again.', tone: 'danger' })
    }
  }

  return (
    <Button variant={variant} size="sm" title={title} ariaLabel={copied ? undefined : ariaLabel} disabled={disabled} onClick={handleClick}>
      {copied ? '✓ Copied' : label}
    </Button>
  )
}
