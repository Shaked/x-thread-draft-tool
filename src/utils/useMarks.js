import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { marksApi } from './api'
import { marksOf } from './markAnchor'
import { FAST_MS, SLOW_AFTER_MS, SLOW_MS, STOP_AFTER_MS } from './useDraftLive'

// The marks of the open draft (docs/plans/draft-marks.md 3.3 and 3.7): loaded when the editor opens, anchored to the text the browser holds
// (`marksOf`), written optimistically with one queue per mark, and checked again while the draft has open marks. Marks are never written to
// IndexedDB (`draftCache`): they are read from the server each time.
const GROW_DELAY_MS = 400
const NOT_SAVED = 'Mark not saved. Check your connection.'
const CLEARED = 'This mark was already cleared.'

// Why a write failed, in words for the toast. A 404 on a change is a mark that an AI app (or another tab) cleared meanwhile; a 404 on a new
// mark is a post or draft that is gone, which is "not saved" too. The limit of 100 marks has its own words from the server.
const failureOf = (error, { creating = false } = {}) => {
  if (error?.status === 404 && !creating) return CLEARED
  return error?.code === 'too_many' ? error.message : NOT_SAVED
}

/**
 * `useMarks(draftId, { enabled, posts, notify })`. `enabled` is false when mark features are not available (the flag is off, the draft is
 * locked or published, a cached copy): then nothing loads and no request is made. `posts` are the posts on screen. `notify(message, tone)`
 * shows a toast. Answers:
 * - `marks`: every mark with its `status` (`ok`, `moved`, `stale` or `gone`) and `post_index`, from `marksOf`;
 * - `create(spec)`: a new mark that shows at once (`spec`: `{ post_id, start, end, quote, kind }`);
 * - `grow(id, { start, end, quote })`: a longer mark that shows at once; its PATCH goes out 400 ms after the last call;
 * - `createNow(spec)`, `update(id, patch)` and `remove(id)`: the dialog's writes. They wait for the server and answer `{ ok, status }`;
 * - `resolveId(id)`: the current id of a mark made in this session (an optimistic id becomes the server's id when the POST answers).
 * A write that fails puts the mark back to what the server last said, reloads the list and shows a danger toast.
 */
export function useMarks(draftId, { enabled, posts, notify }) {
  const [list, setList] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const confirmed = useRef(new Map()) // id -> the mark as the server last answered
  const queues = useRef(new Map()) // id -> { id, chain, timer, range, running, dead }
  const aliases = useRef(new Map()) // optimistic id -> server id
  const etag = useRef(null)
  const counter = useRef(0)
  const writes = useRef(0) // counts every write started or ended, so a poll answer that crossed a write can be dropped
  const activity = useRef(0)
  const paused = useRef(false)
  const latest = useRef({})
  useEffect(() => {
    latest.current = { list, notify, draftId }
  })

  const resolveId = useCallback((id) => aliases.current.get(id) ?? id, [])
  const say = (message, tone = 'danger') => latest.current.notify?.(message, tone)
  const busy = () => [...queues.current.values()].some((queue) => queue.timer !== null || queue.running > 0)

  const take = useCallback((marks, tag) => {
    confirmed.current = new Map(marks.map((mark) => [mark.id, mark]))
    etag.current = tag
    setList(marks)
  }, [])

  // The server's state, replacing the screen's. `quiet` ignores a failure (a background reload after a failed write).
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

  // Load when the editor opens. An answer of any failure (the flag switched off, a locked draft, offline) leaves the list empty.
  useEffect(() => {
    if (!enabled) return undefined
    let stopped = false
    // A tap made before this answers keeps its mark: the answer is dropped and the poll (the list is not empty) catches up.
    const seen = writes.current
    marksApi
      .list(draftId)
      .then((answer) => !stopped && answer.changed && !busy() && writes.current === seen && take(answer.marks, answer.etag))
      .catch(() => {})
      .finally(() => !stopped && setLoaded(true))
    const open = queues.current
    const renamed = aliases.current
    return () => {
      stopped = true
      open.forEach((queue) => clearTimeout(queue.timer))
      open.clear()
      renamed.clear()
      confirmed.current = new Map()
      etag.current = null
      setList([])
      setLoaded(false)
    }
  }, [enabled, draftId, take])

  // The poll (3.7): the live-update rates, only while the page is visible and the draft has an open mark; one check when the page becomes
  // visible again (a mark made on another device). A write in flight skips the check, and an answer that lands after one starts is dropped.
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
        const answer = await marksApi.list(draftId, etag.current)
        if (!stopped && answer.changed && !busy() && writes.current === seen) {
          activity.current = Date.now()
          take(answer.marks, answer.etag)
        }
      } catch {
        // Tried again at the next tick.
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

  // One queue per mark: its writes go out in order, and a PATCH only after its POST has answered. A job never throws.
  const queueOf = (id) => {
    const key = resolveId(id)
    let queue = queues.current.get(key)
    if (!queue) {
      queue = { id: key, chain: Promise.resolve(), timer: null, range: null, running: 0, dead: false }
      queues.current.set(key, queue)
    }
    return queue
  }
  const enqueue = (queue, job) => {
    queue.running += 1
    writes.current += 1
    const run = queue.chain.then(() => (queue.dead ? { ok: false } : job())).finally(() => {
      queue.running -= 1
      writes.current += 1
    })
    queue.chain = run.catch(() => {})
    return run
  }
  const forget = (queue) => {
    queue.dead = true
    clearTimeout(queue.timer)
    queue.timer = null
    queues.current.delete(queue.id)
    confirmed.current.delete(queue.id)
    setList((marks) => marks.filter((mark) => mark.id !== queue.id))
  }
  // A write failed: the mark goes back to what the server last said (or disappears when it never existed), the list is read again.
  const rollback = (queue, error) => {
    const creating = !confirmed.current.has(queue.id)
    if (error?.status === 404 || creating) forget(queue)
    else setList((marks) => marks.map((mark) => (mark.id === queue.id ? confirmed.current.get(queue.id) : mark)))
    say(failureOf(error, { creating }))
    reload()
  }
  const settle = (queue, saved) => {
    confirmed.current.set(saved.id, saved)
    setList((marks) => marks.map((mark) => (mark.id === queue.id ? { ...mark, kind: saved.kind, note: saved.note, updated_at: saved.updated_at } : mark)))
  }

  // A new mark of any kind but `note`: it shows now and is sent now.
  const create = (spec) => {
    counter.current += 1
    const id = `local-${counter.current}`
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
        // The screen keeps its own range (a grow may have come since); only the identity and the clock come from the server.
        setList((marks) => marks.map((mark) => (mark.id === id ? { ...mark, id: saved.id, created_at: saved.created_at, updated_at: saved.updated_at } : mark)))
        return { ok: true }
      } catch (error) {
        rollback(queue, error)
        queue.dead = true
        return { ok: false, status: error?.status }
      }
    })
  }

  const sendRange = (queue) => {
    const range = queue.range
    queue.timer = null
    queue.range = null
    return enqueue(queue, async () => {
      try {
        settle(queue, await marksApi.update(latest.current.draftId, queue.id, range))
        return { ok: true }
      } catch (error) {
        rollback(queue, error)
        return { ok: false, status: error?.status }
      }
    })
  }

  // A longer (or shorter) mark: the screen follows each tap, the PATCH goes out 400 ms after the last one (the latest range wins).
  const grow = (id, range) => {
    const queue = queueOf(id)
    setList((marks) => marks.map((mark) => (mark.id === queue.id ? { ...mark, ...range } : mark)))
    queue.range = range
    writes.current += 1
    clearTimeout(queue.timer)
    queue.timer = setTimeout(() => sendRange(queue), GROW_DELAY_MS)
  }

  // The dialog's writes wait for the server. A change of range that is still waiting for its 400 ms goes out with them.
  const update = (id, patch) => {
    const queue = queueOf(id)
    const body = { ...queue.range, ...patch }
    clearTimeout(queue.timer)
    queue.timer = null
    queue.range = null
    return enqueue(queue, async () => {
      try {
        settle(queue, await marksApi.update(latest.current.draftId, queue.id, body))
        return { ok: true }
      } catch (error) {
        rollback(queue, error)
        return { ok: false, status: error?.status }
      }
    })
  }

  const createNow = async (spec) => {
    writes.current += 1
    try {
      const saved = await marksApi.create(latest.current.draftId, spec)
      confirmed.current.set(saved.id, saved)
      // A poll that answered first may already show it.
      setList((marks) => [...marks.filter((mark) => mark.id !== saved.id), saved])
      writes.current += 1
      return { ok: true, mark: saved }
    } catch (error) {
      say(failureOf(error, { creating: true }))
      return { ok: false, status: error?.status }
    }
  }

  const remove = (id) => {
    const queue = queueOf(id)
    clearTimeout(queue.timer)
    queue.timer = null
    queue.range = null
    return enqueue(queue, async () => {
      try {
        await marksApi.resolve(latest.current.draftId, [queue.id])
        forget(queue)
        say('Mark removed', 'neutral')
        return { ok: true }
      } catch (error) {
        say(failureOf(error))
        return { ok: false, status: error?.status }
      }
    })
  }

  const marks = useMemo(() => marksOf(posts, list), [posts, list])
  return { marks, loaded, create, grow, createNow, update, remove, resolveId, reload }
}
