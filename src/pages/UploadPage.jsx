import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { compressImage } from '../utils/compressImage'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import UploadArea from '../components/UploadArea'
import Page from '../ui/Page'
import Stack from '../ui/Stack'

const MAX_FILE_SIZE = 5 * 1024 * 1024
const DEAD = 'This link has expired or was already used. Ask for a new one.'

async function call(token, path, init = {}) {
  const res = await fetch(`/api${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` }, referrerPolicy: 'no-referrer' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(body.error || 'The upload failed. Try again.'), { status: res.status })
  return body
}

export default function UploadPage() {
  const { hash } = useLocation()
  let token
  try {
    token = decodeURIComponent(hash.slice(1))
  } catch {
    token = ''
  }
  return <UploadLink key={token} token={token} />
}

function UploadLink({ token }) {
  const [info, setInfo] = useState(null)
  const [dead, setDead] = useState(!token)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [thumbs, setThumbs] = useState([])
  const [attempt, setAttempt] = useState(0)
  const remaining = info?.remaining ?? 0
  const total = remaining + thumbs.length
  const finished = info !== null && remaining === 0
  const urls = useRef([])
  const active = useRef(null)
  const sending = useRef(false)

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    const { signal } = controller
    active.current = signal
    const previews = urls.current
    call(token, '/upload-links', { signal }).then((data) => {
      if (!signal.aborted) setInfo(data)
    }).catch((err) => {
      if (signal.aborted) return
      if (err.status === 410) setDead(true)
      else setError('Could not check the upload link.')
    })
    return () => {
      controller.abort()
      previews.forEach((src) => URL.revokeObjectURL(src))
    }
  }, [token, attempt])

  const expires = Date.parse(info?.expires_at)
  useEffect(() => {
    if (!Number.isFinite(expires) || finished || dead) return
    const timer = setTimeout(() => setDead(true), Math.max(0, expires - Date.now()))
    return () => clearTimeout(timer)
  }, [expires, finished, dead])

  const addFiles = useCallback(
    async (files) => {
      const { current: signal } = active
      const list = Array.from(files)
      if (sending.current || dead || !remaining || !list.length) return
      setError(null)
      if (list.length > remaining) return setError(`You can add ${remaining} more ${remaining === 1 ? 'image' : 'images'}.`)
      if (list.some((file) => !file.type.startsWith('image/'))) return setError('Only image files are allowed.')
      if (list.some((file) => file.size > MAX_FILE_SIZE)) return setError('Image size must be less than 5MB.')
      sending.current = true
      setBusy(true)
      try {
        for (const file of list) {
          const small = await compressImage(file)
          if (signal.aborted) return
          if (Date.now() >= expires) return setDead(true)
          const sent = await call(token, '/upload-links/images', { signal, method: 'POST', headers: { 'content-type': small.type }, body: small })
          if (signal.aborted) return
          urls.current.push(URL.createObjectURL(small))
          setThumbs([...urls.current])
          setInfo((current) => ({ ...current, remaining: sent.remaining }))
          if (sent.remaining === 0) break
        }
      } catch (err) {
        if (err.status === 410) setDead(true)
        else setError(err.status ? err.message : 'Could not confirm the upload. Check your connection before trying again.')
      } finally {
        sending.current = false
        setBusy(false)
      }
    },
    [dead, expires, remaining, token]
  )

  useEffect(() => {
    if (dead || !remaining) return
    const onPaste = (event) => {
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
      if (files.length) addFiles(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [dead, remaining, addFiles])

  const retry = () => {
    setError(null)
    setAttempt((value) => value + 1)
  }

  return (
    <Page width="narrow">
      <div className="upload-page">
        <Stack gap={6}>
          <Stack gap={2}>
            <h1>{info ? `Add up to ${total} ${total === 1 ? 'image' : 'images'} to post ${info.post}` : 'Add images'}</h1>
            {info && !finished && !dead && (
              <p>One-time link · Expires <time dateTime={info.expires_at}>{new Date(expires).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></p>
            )}
          </Stack>
          {finished ? (
            <Banner tone="success">Done. You can go back to the chat and say it is done.</Banner>
          ) : dead ? (
            <Banner tone="danger" role="alert">{DEAD}</Banner>
          ) : error ? (
            <Banner tone="danger" role="alert" actions={!info && <Button onClick={retry}>Retry</Button>}>{error}</Banner>
          ) : !info && <p role="status">Checking link…</p>}
          {info && <UploadArea busy={busy} remaining={dead ? 0 : remaining} thumbs={thumbs} onFiles={addFiles} />}
        </Stack>
      </div>
    </Page>
  )
}
