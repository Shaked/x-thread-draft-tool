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
    const message = LINKED_TEXT[url.searchParams.get('linked')]
    if (!url.searchParams.has('linked')) return
    url.searchParams.delete('linked')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    if (message) toast({ message, tone: 'success' })
  }, [toast])
  return null
}
