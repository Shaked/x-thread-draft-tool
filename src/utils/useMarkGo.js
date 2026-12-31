import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { goDetails, webhookOutcome } from './goDetails'
import { reportGoFailure } from './monitoring'
import { botHooksApi, marksApi } from './api'
import { uploadsPending } from './pendingUploads'

const statusOf = {
  pending: 'Sending',
  sent: 'Sent',
  unknown: 'Delivery uncertain. The bot may already have received it.'
}

const stored = (key) => {
  try {
    return JSON.parse(sessionStorage.getItem(key))
  } catch {
    return null
  }
}

function newAttempt(hookId, markIds) {
  return { requestId: crypto.randomUUID(), hookId, markIds, startedAt: Date.now() }
}

function remember(key, value) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value))
    else sessionStorage.removeItem(key)
  } catch {
    return
  }
}

const contentOf = (mark) => JSON.stringify([
  mark.post_id, mark.target ?? 'text', mark.kind, mark.note ?? '', mark.quote,
  mark.marker?.version, mark.marker?.updated_at, mark.marker?.ask,
  mark.start ?? null, mark.end ?? null, mark.options?.language ?? null, mark.options?.direction ?? null
])

function unchanged(reviewed, saved, confirmed, resolve) {
  const before = new Map(reviewed.map(mark => [resolve(mark.id), mark]))
  return before.size === saved.length && saved.every(mark => {
    const seen = before.get(mark.id)
    return seen && contentOf(seen) === contentOf(mark) && confirmed.get(mark.id)?.updated_at === mark.updated_at
  })
}

const activeEditor = (place) => Boolean(place && [place.enabled, place.active, place.allowed].every(Boolean))

function deliveryStatus(delivery, recovering, notice) {
  if (notice) return notice
  if (delivery?.status === 'failed' || delivery?.status === 'unknown') return goDetails[webhookOutcome(delivery)]
  if (delivery?.status === 'sent') return `Sent to ${delivery.bot_label}`
  return statusOf[delivery?.status] ?? (recovering ? statusOf.unknown : '')
}

function deliveryFor(last, ids, selected) {
  const sameMarks = !last?.mark_ids || (last.mark_ids.length === ids.length && last.mark_ids.every(id => selected.has(id)))
  return last?.status === 'pending' || sameMarks ? last : null
}

function statusForHook(recent, delivered, hookId = delivered.bot_hook_id) {
  if (!hookId) return recent
  return { ...recent, [hookId]: delivered }
}

function sendReady({ hook, allowed, count, dialog, busy, store }) {
  return [hook, allowed, count, store.loaded].every(Boolean) && ![dialog, busy, store.saveError].some(Boolean) && !store.marks.some(mark => mark.failed)
}

export function useMarkGo({ enabled, active, userId, draftId, getVersion, allowed, store, dialog }) {
  const key = `xt-mark-go-${userId}-${draftId}`
  const [hooks, setHooks] = useState(null)
  const [recovery, setRecovery] = useState(() => enabled ? stored(key) : null)
  const [picked, setPicked] = useState(() => recovery?.hookId ?? null)
  const [subset, setSubset] = useState(() => recovery?.markIds ?? null)
  const [recent, setRecent] = useState({})
  const [notice, setNotice] = useState('')
  const [preparing, setPreparing] = useState(false)
  const [working, setWorking] = useState(false)
  const inFlight = useRef(false)
  const latest = useRef(null)
  const hook = hooks?.find(item => picked === null ? item.is_default : item.id === picked)
  const recovering = recovery && recovery.hookId === hook?.id
  const open = store.marks.filter(mark => !mark.clearing)
  const selected = new Set((subset ?? open.map(mark => mark.id)).map(store.resolveId))
  const ids = open.map(mark => store.resolveId(mark.id)).filter(id => selected.has(id))
  const last = hook && recent[hook.id]
  const delivery = deliveryFor(last, ids, selected)
  const busy = working || Boolean(recovery) || Object.values(recent).some(item => item.status === 'pending')
  const pending = Boolean(delivery?.status === 'pending' || recovering)
  const canSend = sendReady({ hook, allowed, count: ids.length, dialog, busy, store })

  useLayoutEffect(() => {
    latest.current = { enabled, active, allowed }
    return () => { latest.current = null }
  })

  useEffect(() => {
    if (!enabled || !active) return
    const controller = new AbortController()
    botHooksApi.list(controller.signal).then(setHooks, () => {
      if (!controller.signal.aborted) setNotice('Could not load your bots.')
    })
    marksApi.deliveries(draftId, null, controller.signal).then(deliveries => {
      if (!controller.signal.aborted) setRecent(current => {
        const byHook = { ...current }
        for (const item of deliveries) {
          if (item.bot_hook_id && !byHook[item.bot_hook_id]) byHook[item.bot_hook_id] = item
        }
        return byHook
      })
    }, () => {
      if (!controller.signal.aborted) setNotice('Could not check recent sends.')
    })
    return () => controller.abort()
  }, [enabled, active, draftId])

  function keep(attempt) {
    remember(key, attempt)
    setRecovery(attempt)
  }

  function take(delivered, attempt) {
    setRecent(current => statusForHook(current, delivered, delivered.bot_hook_id ?? attempt?.hookId))
    if (attempt) keep(delivered.status === 'pending' ? attempt : null)
  }

  async function check() {
    const request = recovery ?? (delivery && { requestId: delivery.request_id, hookId: delivery.bot_hook_id })
    if (!request) return null
    const [found] = await marksApi.deliveries(draftId, request.requestId, AbortSignal.timeout(5000))
    if (found) take(found, recovery)
    return found ?? null
  }

  const pendingDelivery = Object.values(recent).find(item => item.status === 'pending')
  const pendingRequest = recovery?.requestId ?? pendingDelivery?.request_id
  const pendingHook = recovery?.hookId ?? pendingDelivery?.bot_hook_id
  useEffect(() => {
    if (!enabled || !active || !pendingRequest || working) return
    let stopped = false
    let timer
    const controller = new AbortController()
    const poll = async () => {
      try {
        const [found] = await marksApi.deliveries(draftId, pendingRequest, controller.signal)
        if (stopped) return
        if (found) setRecent(current => statusForHook(current, found, found.bot_hook_id ?? pendingHook))
        if (found && found.status !== 'pending' && recovery) {
          remember(key, null)
          setRecovery(null)
        }
        if (found && found.status !== 'pending') {
          setNotice('')
          return
        }
        if (!found && recovery && Date.now() - recovery.startedAt > 30000) {
          remember(key, null)
          setRecovery(null)
          setNotice('No delivery found. Review the marks before sending again.')
          return
        }
      } catch {
        if (stopped) return
      }
      timer = setTimeout(poll, 1500)
    }
    poll()
    return () => {
      stopped = true
      controller.abort()
      clearTimeout(timer)
    }
  }, [enabled, active, draftId, key, pendingRequest, pendingHook, recovery, working])

  function pick(id) {
    if (busy) return
    setPicked(id)
    setNotice('')
  }

  function toggle(id, checked) {
    if (busy) return
    const next = new Set(ids)
    if (checked) next.add(store.resolveId(id))
    else next.delete(store.resolveId(id))
    setSubset([...next])
  }

  function useAll() {
    if (!busy) setSubset(null)
  }

  function failure(code) {
    reportGoFailure(code)
    setNotice(goDetails[code])
  }

  function stale(wanted, code) {
    setSubset(wanted.map(store.resolveId))
    failure(code)
    store.setPanel('review')
  }

  async function prepare() {
    if (uploadsPending()) {
      setNotice('An image is still uploading. Send again when it is done.')
      return null
    }
    if (await store.flush() !== true) {
      failure('client_save')
      return null
    }
    const version = getVersion()
    const mediaSaved = await store.waitForRequests()
    const confirmed = await store.waitForWrites()
    if (!mediaSaved || !confirmed) {
      failure('client_writes')
      return null
    }
    if (!activeEditor(latest.current)) return null
    const snapshot = await store.readSnapshot()
    if (!snapshot?.etag || !Number.isInteger(version)) {
      stale(ids, 'client_snapshot')
      return null
    }
    if (version !== snapshot.version || getVersion() !== version) {
      stale(ids, 'client_version')
      return null
    }
    if (!unchanged(open, snapshot.marks, confirmed, store.resolveId)) {
      stale(ids, 'client_marks')
      return null
    }
    return activeEditor(latest.current) ? snapshot : null
  }

  function reject(error, attempt) {
    if (attempt && error.status >= 400 && error.status < 500) keep(null)
    if (error.status === 409 || error.status === 404) {
      const fallback = error.status === 404 ? 'unavailable_target' : 'stale_selection'
      stale(ids, Object.hasOwn(goDetails, error.code) ? error.code : fallback)
      store.reload()
      botHooksApi.list().then(updated => { setPicked(hook.id); setHooks(updated) }, () => {})
    } else if (!attempt) failure('client_snapshot')
    else if (error.status === 429) {
      reportGoFailure('rate_limited')
      setNotice(error.message)
    } else if (!error.status) failure('client_network')
    else if (error.status >= 500) failure('server_error')
    else failure(error.code === 'mark_hooks_off' ? 'disabled' : 'invalid')
  }

  async function send(resendOf) {
    if (inFlight.current || !canSend) return
    if (resendOf ? delivery?.id !== resendOf : delivery?.status === 'unknown') return
    inFlight.current = true
    setWorking(true)
    setPreparing(true)
    setNotice('')
    let attempt
    try {
      const snapshot = await prepare()
      if (!snapshot) return
      attempt = newAttempt(hook.id, [...new Set(ids.map(store.resolveId))])
      keep(attempt)
      setPreparing(false)
      const sent = await marksApi.go(draftId, {
        request_id: attempt.requestId, bot_hook_id: hook.id, hook_updated_at: hook.updated_at,
        mark_ids: attempt.markIds, version: snapshot.version, marks_etag: snapshot.etag,
        ...(resendOf && { resend_of: resendOf })
      }, AbortSignal.timeout(12000))
      take(sent, attempt)
      if (sent.status === 'failed' || sent.status === 'unknown') reportGoFailure(webhookOutcome(sent))
    } catch (error) {
      reject(error, attempt)
    } finally {
      inFlight.current = false
      setPreparing(false)
      setWorking(false)
    }
  }

  async function checkStatus() {
    if (inFlight.current) return null
    try {
      const found = await check()
      setNotice(found ? '' : 'Delivery uncertain. The bot may already have received it.')
      return found
    } catch {
      setNotice('Could not check delivery. Try again.')
      return null
    }
  }

  const status = working ? 'Sending…' : deliveryStatus(delivery, recovering, notice)
  return {
    enabled, hooks, hook, pick, status, pending, delivery, preparing, working, busy, subset,
    checked: id => selected.has(store.resolveId(id)), count: ids.length, toggle, useAll, canSend, send, checkStatus,
    saveError: store.saveError, reviewSaveError: store.reviewSaveError
  }
}
