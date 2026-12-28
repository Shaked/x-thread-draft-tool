import { useEffect, useRef, useState } from 'react'
import { markersApi } from './api'

function resumeKey(userId) {
  return userId ? 'xt-marker-scan-' + userId : null
}

function savedCursor(key) {
  try {
    return key ? sessionStorage.getItem(key) : null
  } catch {
    return null
  }
}

function remember(key, cursor) {
  if (!key) return
  try {
    if (cursor) sessionStorage.setItem(key, cursor)
    else sessionStorage.removeItem(key)
  } catch {
    return
  }
}

export function useMarkerScan(userId) {
  const key = resumeKey(userId)
  const [cursor, setCursor] = useState(() => savedCursor(key))
  const [found, setFound] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [paused, setPaused] = useState(false)
  const pause = useRef(false)
  const run = useRef(0)
  useEffect(() => () => { run.current++ }, [])

  const scan = async () => {
    if (busy) return
    const id = ++run.current
    pause.current = false
    setPaused(false)
    setBusy(true)
    setError(null)
    if (!cursor) setFound(null)
    let next = cursor
    try {
      do {
        const result = await markersApi.suggest(next)
        if (run.current !== id) return
        next = result.cursor ?? null
        remember(key, next)
        setCursor(next)
        setFound(result)
      } while (next && !pause.current)
    } catch (err) {
      if (run.current !== id) return
      if (err.code === 'scan_changed') {
        remember(key, null)
        setCursor(null)
        setFound(null)
      }
      setError(err.message)
    } finally {
      if (run.current === id) setBusy(false)
    }
  }

  const stop = () => {
    pause.current = true
    setPaused(true)
  }
  const added = suggestion => setFound(current => current && ({
    ...current,
    saved: true,
    suggestions: current.suggestions.filter(other => other.key !== suggestion.key)
  }))
  return { cursor, found, busy, paused, error, scan, stop, added }
}
