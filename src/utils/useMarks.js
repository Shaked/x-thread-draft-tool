import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { marksApi } from './api'
import { marksOf } from './markAnchor'
import { FAST_MS, SLOW_AFTER_MS, SLOW_MS, STOP_AFTER_MS } from './useDraftLive'

const GROW_DELAY_MS = 400
const NOT_SAVED = 'Mark not saved. Check your connection.'
const CLEARED = 'This mark was already cleared.'
const SELECT_AGAIN = 'The post changed. Select the text again.'
const NOT_REOPENED = 'This mark cannot be reopened. Open History again to see what changed.'
const LOCAL = 'local-'

const failureOf = (error, { creating = false } = {}) => {
  if (error?.status === 404 && !creating) return CLEARED
  return [403, 409].includes(error?.status) && error?.code && error?.message ? error.message : NOT_SAVED
}

export function useMarks(draftId, { enabled, posts, notify, flush, trackSaves = false }) {
  const [list, setList] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const [saveError, setSaveError] = useState(false)
  const failures = useRef(new Set())
  const direct = useRef(new Set())
  const confirmed = useRef(new Map())
  const cleared = useRef(new Set())
  const queues = useRef(new Map())
  const aliases = useRef(new Map())
  const etag = useRef(null)
  const etagWrites = useRef(0)
  const counter = useRef(0)
  const writes = useRef(0)
  const activity = useRef(0)
  const paused = useRef(false)
  const latest = useRef({})
  useEffect(() => {
    latest.current = { list, notify, draftId, flush, trackSaves }
  })

  const resolveId = useCallback((id) => aliases.current.get(id) ?? id, [])
  const say = (message, tone = 'danger') => latest.current.notify?.(message, tone)
  const failedWrite = (error, inline, message = failureOf(error)) => {
    if (!inline) say(message)
    return { ok: false, status: error?.status, ...(inline && { message, code: error?.code }) }
  }
  const busy = () => [...queues.current.values()].some((queue) => queue.timer !== null || queue.running > 0)

  const take = useCallback((answer, tag) => {
    const marks = cleared.current.size ? answer.filter((mark) => !cleared.current.has(mark.id)) : answer
    confirmed.current = new Map(marks.map((mark) => [mark.id, mark]))
    etag.current = tag
    etagWrites.current = writes.current
    setList(marks)
  }, [])

  const reload = useCallback(
    async (quiet = true) => {
      try {
        const answer = await marksApi.list(draftId)
        if (answer.changed) take(answer.marks, answer.etag)
      } catch (error) {
        if (!quiet) throw error
      }
    },
    [draftId, take]
  )

  useEffect(() => {
    if (!enabled) return undefined
    let stopped = false
    const seen = writes.current
    marksApi
      .list(draftId)
      .then((answer) => !stopped && answer.changed && !busy() && writes.current === seen && take(answer.marks, answer.etag))
      .catch(() => {})
      .finally(() => !stopped && setLoaded(true))
    const open = queues.current
    const renamed = aliases.current
    const done = cleared.current
    const errors = failures.current
    const immediate = direct.current
    return () => {
      stopped = true
      open.forEach((queue) => clearTimeout(queue.timer))
      open.clear()
      renamed.clear()
      confirmed.current = new Map()
      done.clear()
      errors.clear()
      immediate.clear()
      etag.current = null
      setList([])
      setLoaded(false)
      setSaveError(false)
    }
  }, [enabled, draftId, take])

  const hasMarks = list.length > 0
  useEffect(() => {
    if (!enabled || !loaded) return undefined
    activity.current = Date.now()
    let timer = null
    let stopped = false
    let inFlight = false
    const visible = () => document.visibilityState === 'visible'
    const check = async () => {
      if (inFlight || busy()) return
      inFlight = true
      const seen = writes.current
      try {
        const answer = await marksApi.list(draftId, etagWrites.current === writes.current ? etag.current : null)
        if (!stopped && answer.changed && !busy() && writes.current === seen) {
          activity.current = Date.now()
          take(answer.marks, answer.etag)
        }
      } catch {
        return
      } finally {
        inFlight = false
      }
    }
    const delayFor = () => {
      const idle = Date.now() - activity.current
      if (idle >= STOP_AFTER_MS) {
        paused.current = true
        return null
      }
      return idle >= SLOW_AFTER_MS ? SLOW_MS : FAST_MS
    }
    const schedule = (ms) => {
      clearTimeout(timer)
      timer = !stopped && hasMarks && visible() && ms !== null ? setTimeout(tick, ms) : null
    }
    async function tick() {
      timer = null
      if (stopped || !visible()) return
      await check()
      if (!stopped) schedule(delayFor())
    }
    const onVisibility = () => {
      if (!visible()) return clearTimeout(timer)
      activity.current = Date.now()
      paused.current = false
      clearTimeout(timer)
      tick()
    }
    const onInput = () => {
      activity.current = Date.now()
      if (paused.current) {
        paused.current = false
        setEpoch((value) => value + 1)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('keydown', onInput, { capture: true, passive: true })
    window.addEventListener('pointerdown', onInput, { capture: true, passive: true })
    schedule(delayFor())
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('keydown', onInput, { capture: true })
      window.removeEventListener('pointerdown', onInput, { capture: true })
    }
  }, [enabled, loaded, hasMarks, draftId, epoch, take])

  const queueOf = (id) => {
    const key = resolveId(id)
    let queue = queues.current.get(key)
    if (!queue) {
      queue = { id: key, chain: Promise.resolve(), timer: null, range: null, absorb: new Set(), running: 0, dead: false }
      queues.current.set(key, queue)
    }
    return queue
  }
  const enqueue = (queue, job) => {
    queue.running += 1
    writes.current += 1
    const run = queue.chain.then(async () => {
      if (queue.dead) return skip(queue)
      const result = await job()
      if (latest.current.trackSaves) {
        if (result.ok) failures.current.delete(queue)
        else failures.current.add(queue)
        setSaveError(failures.current.size > 0)
      }
      return result
    }).finally(() => {
      queue.running -= 1
      writes.current += 1
    })
    queue.chain = run.catch(() => {})
    return run
  }
  const skip = (queue) => {
    const left = takeAbsorbed(queue)
    left.forEach(release)
    if (left.length) reload()
    return { ok: false }
  }
  const forget = (queue) => {
    queue.dead = true
    clearTimeout(queue.timer)
    queue.timer = null
    queues.current.delete(queue.id)
    confirmed.current.delete(queue.id)
    setList((marks) => marks.filter((mark) => mark.id !== queue.id))
  }
  const rollback = (queue, error, inline) => {
    const creating = String(queue.id).startsWith(LOCAL)
    if (error?.status === 404 || creating) forget(queue)
    else if (confirmed.current.has(queue.id)) settle(queue, confirmed.current.get(queue.id), true)
    reload()
    return failedWrite(error, inline, failureOf(error, { creating }))
  }
  const settle = (queue, saved, range = false) => {
    confirmed.current.set(saved.id, saved)
    const next = { kind: saved.kind, note: saved.note, marker: saved.marker, updated_at: saved.updated_at, ...('options' in saved && { options: saved.options }), ...(range && { start: saved.start, end: saved.end, quote: saved.quote }) }
    setList((marks) => marks.map((mark) => (mark.id === queue.id ? { ...mark, ...next } : mark)))
  }

  const create = (spec) => {
    counter.current += 1
    const id = `${LOCAL}${counter.current}`
    setList((marks) => [...marks, { ...spec, id, note: '', status: 'ok' }])
    const queue = queueOf(id)
    enqueue(queue, async () => {
      try {
        const saved = await marksApi.create(latest.current.draftId, spec)
        aliases.current.set(id, saved.id)
        queues.current.delete(id)
        Object.assign(queue, { id: saved.id })
        queues.current.set(saved.id, queue)
        confirmed.current.set(saved.id, saved)
        setList((marks) => marks.map((mark) => (mark.id === id ? { ...mark, id: saved.id, marker: saved.marker, created_at: saved.created_at, updated_at: saved.updated_at } : mark)))
        return { ok: true }
      } catch (error) {
        rollback(queue, error)
        queue.dead = true
        return { ok: false, status: error?.status }
      }
    })
    return id
  }

  const takeAbsorbed = (queue) => {
    const taken = [...queue.absorb]
    queue.absorb.clear()
    return taken
  }
  const release = (other) => {
    other.dead = false
    if (queues.current.get(other.id) === other) queues.current.delete(other.id)
  }
  const clearAbsorbed = async (others) => {
    await Promise.all(others.map((other) => other.chain))
    const ids = others.map((other) => other.id).filter((id) => !String(id).startsWith(LOCAL))
    if (ids.length) await marksApi.resolve(latest.current.draftId, ids, 'cleanup')
    others.forEach(forget)
  }

  const patchKeeper = async (queue, body, takeRange = false, inline = false) => {
    const others = takeAbsorbed(queue)
    try {
      const { split_mark: right, restored_marks: restored, ...saved } = await marksApi.update(latest.current.draftId, queue.id, body)
      settle(queue, saved, takeRange)
      const pieces = restored ?? (right ? [right] : [])
      if (pieces.length) {
        const ids = new Set(pieces.map(piece => piece.id))
        for (const piece of pieces) confirmed.current.set(piece.id, piece)
        setList(marks => [...marks.filter(mark => !ids.has(mark.id)), ...pieces])
      }
      if (others.length) await clearAbsorbed(others)
      return { ok: true }
    } catch (error) {
      others.forEach(release)
      return rollback(queue, error, inline)
    }
  }

  const sendRange = (queue) => {
    const sent = queue.range
    clearTimeout(queue.timer)
    queue.timer = null
    queue.range = null
    return enqueue(queue, async () => {
      const range = queue.range ?? sent
      clearTimeout(queue.timer)
      queue.timer = null
      queue.range = null
      return patchKeeper(queue, range)
    })
  }

  async function waitForWrites() {
    while (busy() || direct.current.size > 0) {
      const pending = [...queues.current.values()]
      for (const queue of pending) {
        if (queue.timer !== null) sendRange(queue)
      }
      await Promise.all([...pending.map(queue => queue.chain), ...direct.current])
    }
    return failures.current.size ? null : new Map(confirmed.current)
  }

  function reviewSaveError() {
    failures.current.clear()
    setSaveError(false)
  }

  async function readSnapshot() {
    const seen = writes.current
    const answer = await marksApi.list(draftId)
    if (!answer.changed || writes.current !== seen || busy()) return null
    take(answer.marks, answer.etag)
    return answer
  }

  const grow = (id, range) => {
    const queue = queueOf(id)
    setList((marks) => marks.map((mark) => (mark.id === queue.id ? { ...mark, ...range } : mark)))
    queue.range = range
    writes.current += 1
    clearTimeout(queue.timer)
    queue.timer = setTimeout(() => sendRange(queue), GROW_DELAY_MS)
  }

  const merge = (id, range, absorb) => {
    const queue = queueOf(id)
    const gone = absorb.map((other) => queueOf(other)).filter((other) => other !== queue)
    const hidden = new Set([...absorb, ...gone.map((other) => other.id)])
    for (const other of gone) {
      clearTimeout(other.timer)
      other.timer = null
      other.range = null
      other.dead = true
      other.absorb.forEach((inner) => queue.absorb.add(inner))
      other.absorb.clear()
      queue.absorb.add(other)
    }
    setList((marks) => marks.filter((mark) => !hidden.has(mark.id)).map((mark) => (mark.id === queue.id ? { ...mark, ...range } : mark)))
    queue.range = range
    writes.current += 1
    clearTimeout(queue.timer)
    queue.timer = setTimeout(() => sendRange(queue), GROW_DELAY_MS)
  }

  const update = (id, patch, { inline } = {}) => {
    const queue = queueOf(id)
    const body = { ...queue.range, ...patch }
    clearTimeout(queue.timer)
    queue.timer = null
    queue.range = null
    return enqueue(queue, () => patchKeeper(queue, body, 'start' in patch, inline))
  }

  const clearQuietly = async (id) => {
    try {
      await marksApi.resolve(latest.current.draftId, [id], 'cleanup')
    } catch {
      writes.current += 1
      await reload()
      return false
    }
    cleared.current.add(id)
    confirmed.current.delete(id)
    setList((marks) => marks.filter((mark) => mark.id !== id))
    writes.current += 1
    return true
  }

  const createNow = (spec, options) => {
    const task = createImmediately(spec, options)
    direct.current.add(task)
    task.then(() => direct.current.delete(task), () => direct.current.delete(task))
    return task
  }

  const createImmediately = async (spec, { cancelled = () => false, keepServerWords = false, inline, send = marksApi.create } = {}) => {
    writes.current += 1
    try {
      await latest.current.flush?.()
      if (cancelled()) {
        writes.current += 1
        return { ok: false, cancelled: true }
      }
      const saved = await send(latest.current.draftId, spec)
      if (cancelled()) {
        await clearQuietly(saved.id)
        return { ok: false, cancelled: true }
      }
      confirmed.current.set(saved.id, saved)
      setList((marks) => [...marks.filter((mark) => mark.id !== saved.id), saved])
      writes.current += 1
      return { ok: true, mark: saved }
    } catch (error) {
      return failedWrite(error, inline, error?.code === 'stale_text' && !keepServerWords ? SELECT_AGAIN : failureOf(error, { creating: true }))
    }
  }

  const reopen = async (id, place) => {
    const result = await createNow(place, { inline: true, send: (draft, where) => marksApi.reopen(draft, id, where) })
    if (result.ok) cleared.current.delete(id)
    return !result.ok && !result.code && [404, 409].includes(result.status) ? { ...result, message: NOT_REOPENED } : result
  }

  const restoreRange = (id, { before, range, kind, note, restore }) => {
    if (!restore) return update(id, before, { inline: true })
    const queue = queueOf(id)
    if (queue.timer !== null) sendRange(queue)
    return enqueue(queue, async () => {
      const saved = confirmed.current.get(queue.id)
      if (!saved || saved.kind !== kind || saved.note !== note || saved.start !== range.start || saved.end !== range.end || saved.quote !== range.quote) {
        return { ok: false, message: SELECT_AGAIN }
      }
      const restore_ranges = { ...restore, updated_at: saved.updated_at }
      return patchKeeper(queue, { ...range, kind, restore_ranges }, true, true)
    })
  }

  const remove = (id, { inline, as = 'dismissed' } = {}) => {
    const queue = queueOf(id)
    clearTimeout(queue.timer)
    queue.timer = null
    queue.range = null
    return enqueue(queue, async () => {
      const others = takeAbsorbed(queue)
      try {
        await Promise.all(others.map((other) => other.chain))
        const extra = others.map((other) => other.id).filter((other) => !String(other).startsWith(LOCAL))
        await marksApi.resolve(latest.current.draftId, [queue.id, ...extra], as)
        others.forEach(forget)
        forget(queue)
        if (!inline) say('Mark removed', 'neutral')
        return { ok: true }
      } catch (error) {
        others.forEach(release)
        if (others.length) reload()
        return failedWrite(error, inline)
      }
    })
  }

  const marks = useMemo(() => marksOf(posts, list), [posts, list])
  return { marks, loaded, create, grow, merge, restoreRange, createNow, reopen, clearQuietly, update, remove, resolveId, reload, readSnapshot, waitForWrites, saveError, reviewSaveError }
}
