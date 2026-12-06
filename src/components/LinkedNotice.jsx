import { useEffect } from 'react'
import { useToast } from '../ui/Toast'

// After a sign-in linked an X account and a GitHub account (#830), the server lands on /?linked=x or /?linked=github.
// The notice shows once: the parameter is removed from the address right away, so a reload does not show it again.
export const LINKED_TEXT = {
  x: 'Your X account is now linked to this account.',
  github: 'Your GitHub account is now linked to this account.'
}

export default function LinkedNotice() {
  const toast = useToast()
  useEffect(() => {
    const url = new URL(window.location.href)
    const key = url.searchParams.get('linked')
    // Only the two known keys: a name such as __proto__ must never reach the toast.
    const message = Object.hasOwn(LINKED_TEXT, key) ? LINKED_TEXT[key] : null
    if (!url.searchParams.has('linked')) return
    url.searchParams.delete('linked')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    if (message) toast({ message, tone: 'success' })
  }, [toast])
  return null
}
