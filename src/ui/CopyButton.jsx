import { useEffect, useRef, useState } from 'react'
import IconButton from './IconButton'
import './CopyButton.css'

const COPIED_MS = 2000

// Says what was copied to a screen reader; nothing is drawn. Mounted empty, so the first message is announced.
export function CopiedStatus({ children }) {
  return (
    <span className="ui-copy-button__status" role="status" aria-live="polite">
      {children}
    </span>
  )
}

// An icon-only copy button that owns the "Copied" state: for 2 s the icon is a tick and the label says "Copied" (same size),
// and a polite live region says it too. `action` (default: write `text` to the clipboard) may be async; if it throws,
// `onFail` is called and the page shows the danger toast.
export default function CopyButton({ text, label = 'Copy', action, onFail }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    try {
      await (action ? action() : navigator.clipboard.writeText(text))
    } catch {
      onFail?.()
      return
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_MS)
  }
  return (
    <>
      <IconButton icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : label} variant="secondary" onClick={copy} />
      <CopiedStatus>{copied ? 'Copied' : ''}</CopiedStatus>
    </>
  )
}
