import { useState } from 'react'
import { draftsApi } from '../utils/api'
import Menu from '../ui/Menu'
import { useToast } from '../ui/Toast'
import { useViewAsReason } from '../utils/viewAs'

// The lifetimes the Share menu offers. One hour is the default.
const LIFETIMES = [
  { label: '15 minutes', seconds: 15 * 60 },
  { label: '1 hour', seconds: 60 * 60, isDefault: true },
  { label: '1 day', seconds: 24 * 60 * 60 },
  { label: '7 days', seconds: 7 * 24 * 60 * 60 }
]

/** Share: a menu of reusable links with a chosen lifetime, and two one-time links (for an agent, and an X preview). Each link is copied to the clipboard; a toast confirms it. */
export default function ShareLinkButton({ draftId, disabledReason }) {
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const reason = useViewAsReason() || disabledReason

  const appOrigin = () => window.location.origin.replace(/\/$/, '')

  const share = async (lifetime) => {
    if (busy) return
    setBusy(true)
    try {
      const token = await draftsApi.createShareToken(draftId, { expires_in: lifetime.seconds, one_time: false })
      if (!token) throw new Error('No token returned')

      await navigator.clipboard.writeText(`${appOrigin()}/x-thread-preview/${token}`)

      toast({ message: `Link copied. It stops working in ${lifetime.label}.`, tone: 'success' })
    } catch (err) {
      console.error('Share link error:', err)
      toast({ message: err.message || 'Failed to create link', tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  // One-time links: the default token, which works once within 1 hour.
  const oneTime = async ({ path, message, errorLabel }) => {
    if (busy) return
    setBusy(true)
    try {
      const token = await draftsApi.createShareToken(draftId)
      if (!token) throw new Error('No token returned')

      await navigator.clipboard.writeText(`${appOrigin()}${path(token)}`)

      toast({ message, tone: 'success' })
    } catch (err) {
      console.error(`${errorLabel} error:`, err)
      toast({ message: err.message || 'Failed to create link', tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const agentLink = () =>
    oneTime({
      path: (token) => `/api/share/${token}.md`,
      message: 'One-time markdown link copied. It works once, within 1 hour.',
      errorLabel: 'Agent link'
    })

  const xLink = () =>
    oneTime({
      path: (token) => `/x-thread-preview/${token}`,
      message: 'One-time X-thread link copied. It works once, within 1 hour.',
      errorLabel: 'X thread link'
    })

  return (
    <Menu
      trigger={{ label: 'Share', icon: 'share', variant: 'secondary', loading: busy, disabledReason: reason, title: 'Share a link that stops working after a set time' }}
      items={[
        ...LIFETIMES.map((lifetime) => ({
          label: lifetime.isDefault ? `${lifetime.label} (default)` : lifetime.label,
          onSelect: () => share(lifetime)
        })),
        { label: 'One-time link for an agent', onSelect: agentLink },
        { label: 'One-time X preview link', onSelect: xLink }
      ]}
    />
  )
}
