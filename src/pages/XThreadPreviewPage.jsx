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
const REFRESH_MS = 8 * 60 * 1000
const WRONG_KEY = 'The key in this link does not open the draft. Ask for a new link. המפתח שבקישור הזה לא פותח את הטיוטה. בקשו קישור חדש.'

export default function XThreadPreviewPage() {
  const { token } = useParams()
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
        return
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

        const key = shareKeyFromHash(window.location.hash)
        const res = await fetch(`/api/share/${encodeURIComponent(token)}?format=${key ? 'sealed' : 'html'}`, {
          method: 'GET',
          credentials: 'same-origin',
          headers: { Accept: key ? 'application/json' : 'text/html' }
        })

        const text = await res.text()
        if (!res.ok) {
          if (res.status === 410 && text.includes('This draft is private')) throw new Error(NEEDS_KEY)
          if (res.status === 410) throw new Error('This link expired, was already used or was revoked. Ask for a new link.')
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
