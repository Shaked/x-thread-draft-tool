import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import BrandLink from '../ui/BrandLink'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Stack from '../ui/Stack'
import Page from '../ui/Page'
import Skeleton from '../ui/Skeleton'
import PreviewFrame from '../components/PreviewFrame'
import { renderHtml } from '../../server/share/render.js'
import { decryptSnapshot, shareKeyFromHash } from '../utils/lockedShare'

const NEEDS_KEY =
  'This draft is private. This link is missing its key (the part after #). Open the whole link in a browser. הטיוטה הזאת פרטית. בקישור הזה חסר המפתח (החלק אחרי #). פתחו את כל הקישור בדפדפן.'
// Signed image links in the share HTML last 10 minutes (LINK_SECONDS in server/image-links.js). A page that stays open asks
// for the HTML again, while the tab is hidden or when it is shown again after 8 minutes, so the links stay fresh. A failed
// refresh keeps the page as it is.
const REFRESH_MS = 8 * 60 * 1000
const WRONG_KEY = 'The key in this link does not open the draft. Ask for a new link. המפתח שבקישור הזה לא פותח את הטיוטה. בקשו קישור חדש.'

export default function XThreadPreviewPage() {
  const { token } = useParams()
  // The key is in the part after #. A recipient may paste the whole link into this tab after the first try: that is only a
  // change of the fragment. One value, read from the address bar, feeds the load: both events only set it, and the same value
  // twice is no change, so one navigation starts one load (a second sealed read would find a one-time link used up).
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const onHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHash)
    window.addEventListener('popstate', onHash)
    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('popstate', onHash)
    }
  }, [])
  // The answer belongs to one load (token and fragment); an answer of an earlier load is not shown.
  const loadId = `${token}${hash}`
  const [result, setResult] = useState({ id: null, error: null, html: null })
  const error = result.id === loadId ? result.error : null
  const html = result.id === loadId ? result.html : null

  useEffect(() => {
    let cancelled = false
    let timer = null
    let stopped = false
    let lastGood = Date.now()
    let busy = false

    // A refresh swaps the frame's document, so the reader's scroll position is lost: it runs only while the tab is hidden, and
    // once when the tab is shown again after a long time away. The frame is a sandbox (no allow-same-origin), so its position
    // cannot be read or restored from here. A 410 (expired, used or revoked link) stops it for good and keeps the shown page.
    const refresh = async () => {
      if (busy || stopped) return
      busy = true
      try {
        const res = await fetch(`/api/share/${encodeURIComponent(token)}?format=html&refresh=1`, {
          credentials: 'same-origin',
          headers: { Accept: 'text/html' }
        })
        if (res.status === 410) {
          stopped = true
          if (timer) clearInterval(timer)
          return
        }
        if (!res.ok) return
        const text = await res.text()
        if (cancelled) return
        lastGood = Date.now()
        setResult({ id: loadId, error: null, html: text })
      } catch {
        // keep the page that is shown
      } finally {
        busy = false
      }
    }
    const onTick = () => {
      if (document.visibilityState === 'hidden') refresh()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastGood > REFRESH_MS) refresh()
    }

    const load = async () => {
      try {
        if (!token) throw new Error('Missing token')

        // A link of a locked draft (#397) ends in #k=<key>. The key never leaves this page: only the token goes to the server, which
        // answers the encrypted snapshot, and this page decrypts it. Without a key the HTML answer is 410 "This draft is private".
        const key = shareKeyFromHash(window.location.hash)
        const res = await fetch(`/api/share/${encodeURIComponent(token)}?format=${key ? 'sealed' : 'html'}`, {
          method: 'GET',
          credentials: 'same-origin',
          headers: { Accept: key ? 'application/json' : 'text/html' }
        })

        const text = await res.text()
        if (!res.ok) {
          if (res.status === 410 && text.includes('This draft is private')) throw new Error(NEEDS_KEY)
          throw new Error(`Preview link failed (${res.status})`)
        }

        if (key) {
          const sealed = JSON.parse(text)
          let snapshot
          try {
            snapshot = await decryptSnapshot(key, sealed.snapshot)
          } catch {
            throw new Error(WRONG_KEY)
          }
          const html = renderHtml({
            title: snapshot.title || '',
            posts: snapshot.posts.map((post) => ({ id: post.id, text: post.text, images: [], embeddedTweet: post.embeddedTweet })),
            author_name: sealed.author_name,
            author_handle: sealed.author_handle,
            author_avatar: sealed.author_avatar,
            created_at: sealed.created_at
          }, { viewNotice: sealed.view_notice === true })
          if (!cancelled) setResult({ id: loadId, error: null, html })
          return
        }

        if (cancelled) return
        setResult({ id: loadId, error: null, html: text })
        // Only a page with signed links needs it: a refresh reloads the frame, so a page without them is left alone.
        if (/&(amp;)?sig=/.test(text)) {
          lastGood = Date.now()
          timer = setInterval(onTick, REFRESH_MS)
          document.addEventListener('visibilitychange', onVisible)
        }
      } catch (err) {
        if (!cancelled) setResult({ id: loadId, error: err.message || 'Failed to load preview', html: null })
      }
    }

    load()
    return () => {
      cancelled = true
      if (timer) clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [token, hash, loadId])

  if (error) {
    return (
      <Page width="narrow">
        <Stack gap={4}>
          <BrandLink />
          <Banner tone="danger" role="alert">{error}</Banner>
          <Button variant="secondary" to="/">Back to Home</Button>
        </Stack>
      </Page>
    )
  }

  if (html !== null) return <PreviewFrame html={html} />

  // The loading state is announced to screen readers (it was a status line before the Skeleton).
  return (
    <Page width="narrow">
      <Stack gap={4}>
        <BrandLink />
        <div role="status" aria-live="polite">
          <Skeleton lines={3} />
        </div>
      </Stack>
    </Page>
  )
}
