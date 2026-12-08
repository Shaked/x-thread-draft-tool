import { useRef, useState } from 'react'
import { draftsApi } from '../utils/api'
import Menu from '../ui/Menu'
import { useToast } from '../ui/Toast'
import { useViewAsReason } from '../utils/viewAs'
import { getUnlocked } from '../utils/privateKeySession'
import { encryptSnapshot, lockedShareLink, newShareKey, openedSnapshot } from '../utils/lockedShare'

// The lifetimes the Share menu offers. One hour is the default.
const LIFETIMES = [
  { label: '15 minutes', seconds: 15 * 60 },
  { label: '1 hour', seconds: 60 * 60, isDefault: true },
  { label: '1 day', seconds: 24 * 60 * 60 },
  { label: '7 days', seconds: 7 * 24 * 60 * 60 }
]

/** Share: a menu of reusable links with a chosen lifetime, and two one-time links (for an agent, and an X preview). Each link is copied to the clipboard; a toast confirms it. */
export default function ShareLinkButton({ draftId, locked = false, draft = null, disabledReason }) {
  const [busy, setBusy] = useState(false)
  // State updates land after the render, so a second click in the same turn still sees busy false. The ref flips at once.
  const inFlight = useRef(false)
  const toast = useToast()
  const reason = useViewAsReason() || disabledReason

  const appOrigin = () => window.location.origin.replace(/\/$/, '')

  // A locked draft (#397): the snapshot is the draft as the editor shows it now (`draft`, already opened, unsaved edits included),
  // or else the saved draft opened with the unlocked key. It is encrypted here with a new share key and only the ciphertext is
  // uploaded. The share key stays in the part of the link after #, which the browser never sends.
  const snapshotNow = async () => {
    if (draft) return { title: draft.title || '', posts: draft.posts.map((post) => ({ id: post.id, text: post.text || '', embeddedTweet: post.embeddedTweet ?? null })) }
    const unlocked = getUnlocked()
    if (!unlocked) throw new Error('Unlock your private drafts key first (Settings, Private drafts).')
    return openedSnapshot(await draftsApi.get(draftId), unlocked.privateKey)
  }
  const lockedLink = async (options) => {
    const key = newShareKey()
    const snapshot = await encryptSnapshot(key, await snapshotNow())
    const token = await draftsApi.createShareToken(draftId, { ...options, snapshot })
    if (!token) throw new Error('No token returned')
    return lockedShareLink(appOrigin(), token, key)
  }

  const share = async (lifetime) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      const options = { expires_in: lifetime.seconds, one_time: false }
      if (locked) {
        await navigator.clipboard.writeText(await lockedLink(options))
      } else {
        const token = await draftsApi.createShareToken(draftId, options)
        if (!token) throw new Error('No token returned')
        await navigator.clipboard.writeText(`${appOrigin()}/x-thread-preview/${token}`)
      }

      toast({ message: `Link copied. It stops working in ${lifetime.label}.`, tone: 'success' })
    } catch (err) {
      console.error('Share link error:', err)
      toast({ message: err.message || 'Failed to create link', tone: 'danger' })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  // One-time links: the default token, which works once within 1 hour.
  const oneTime = async ({ path, message, errorLabel }) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      if (locked) {
        await navigator.clipboard.writeText(await lockedLink({}))
      } else {
        const token = await draftsApi.createShareToken(draftId)
        if (!token) throw new Error('No token returned')
        await navigator.clipboard.writeText(`${appOrigin()}${path(token)}`)
      }

      toast({ message, tone: 'success' })
    } catch (err) {
      console.error(`${errorLabel} error:`, err)
      toast({ message: err.message || 'Failed to create link', tone: 'danger' })
    } finally {
      inFlight.current = false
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
        // An agent's fetch sends no # part, so a locked draft has no link for agents.
        ...(locked ? [] : [{ label: 'One-time link for an agent', onSelect: agentLink }]),
        { label: 'One-time X preview link', onSelect: xLink }
      ]}
    />
  )
}
