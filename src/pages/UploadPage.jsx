import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { compressImage } from '../utils/compressImage'
import { MAX_FILE_BYTES } from '../utils/imageFiles'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import UploadArea from '../components/UploadArea'
import Page from '../ui/Page'
import Stack from '../ui/Stack'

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

function UploadStatus({ finished, dead, error, info, uncertain, notice, retry }) {
  if (finished) return <Banner tone="success">Done. You can go back to the chat and say it is done.</Banner>
  if (dead) return <Banner tone="danger" role="alert">{DEAD}</Banner>
  if (error) {
    const action = (!info || uncertain) && <Button onClick={retry}>{uncertain ? 'Check link' : 'Retry'}</Button>
    return <Banner tone="danger" role="alert" actions={action}>{error}</Banner>
  }
  if (!info || uncertain) return <p role="status">Checking link…</p>
  return notice ? <p role="status">{notice}</p> : null
}

function UploadLink({ token }) {
  const [info, setInfo] = useState(null)
  const [dead, setDead] = useState(!token)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [thumbs, setThumbs] = useState([])
  const [check, setCheck] = useState({})
  const [uncertain, setUncertain] = useState(false)
  const [notice, setNotice] = useState('')
  const remaining = info?.remaining ?? 0
  const total = info?.total
  const available = dead || uncertain ? 0 : remaining
  const finished = info !== null && remaining === 0
  const urls = useRef([])
  const active = useRef(null)
  const sending = useRef(false)

  useEffect(() => {
    const previews = urls.current
    return () => previews.forEach((src) => URL.revokeObjectURL(src))
  }, [])

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    const { signal } = controller
    active.current = signal
    call(token, '/upload-links', { signal }).then((data) => {
      if (signal.aborted) return
      if (!Number.isInteger(data.remaining)) throw new Error()
      setInfo(previous => ({ ...data, total: previous?.total ?? data.remaining }))
      setUncertain(false)
      if (check.remaining !== undefined) {
        setNotice(data.remaining < check.remaining
          ? 'Another slot was used. The last image may already be on the post. Check before adding it again.'
          : 'The number of free slots has not changed. You can try again.')
      }
    }).catch((err) => {
      if (signal.aborted) return
      if (err.status === 410) setDead(true)
      else setError('Could not check the upload link.')
    })
    return () => controller.abort()
  }, [token, check])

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
      if (sending.current || !available || !list.length) return
      setError(null)
      setNotice('')
      if (list.length > remaining) return setError(`You can add ${remaining} more ${remaining === 1 ? 'image' : 'images'}.`)
      if (list.some((file) => !file.type.startsWith('image/'))) return setError('Only image files are allowed.')
      sending.current = true
      setBusy(true)
      let submitted = false
      try {
        for (const file of list) {
          const small = await compressImage(file)
          if (signal.aborted) return
          if (small.size > MAX_FILE_BYTES) return setError('This file is over 4 MB. Choose a smaller one.')
          if (Date.now() >= expires) return setDead(true)
          submitted = true
          const sent = await call(token, '/upload-links/images', { signal, method: 'POST', headers: { 'content-type': small.type }, body: small })
          if (signal.aborted) return
          if (!Number.isInteger(sent.remaining)) throw new Error()
          urls.current.push(URL.createObjectURL(small))
          submitted = false
          setThumbs([...urls.current])
          setInfo((current) => ({ ...current, remaining: sent.remaining }))
          if (sent.remaining === 0) break
        }
      } catch (err) {
        if (signal.aborted) return
        if (err.status === 410) setDead(true)
        else if (!submitted) setError('Could not read this image. Try another file.')
        else if (err.status >= 400 && err.status < 500) setError(err.message)
        else {
          setUncertain(true)
          setError('Could not confirm the upload. Check the link before adding more images.')
        }
      } finally {
        sending.current = false
        setBusy(false)
      }
    },
    [available, expires, remaining, token]
  )

  useEffect(() => {
    if (!available) return
    const onPaste = (event) => {
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
      if (files.length) addFiles(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [available, addFiles])

  const retry = () => {
    setError(null)
    setCheck(uncertain ? { remaining } : {})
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
          <UploadStatus finished={finished} dead={dead} error={error} info={info} uncertain={uncertain} notice={notice} retry={retry} />
          {info && <UploadArea busy={busy} remaining={available} thumbs={thumbs} onFiles={addFiles} />}
        </Stack>
      </div>
    </Page>
  )
}
