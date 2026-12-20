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
// A mark made from a selection in edit mode whose text the server no longer holds at those offsets (3.4): select again, do not "save".
const SELECT_AGAIN = 'The post changed. Select the text again.'
const LOCAL = 'local-' // the id of a mark shown before its POST has answered

// Why a write failed, in words for the toast. A 404 on a change is a mark that an AI app (or another tab) cleared meanwhile; a 404 on a new
// mark is a post or draft that is gone, which is "not saved" too. A 403 or 409 with a code is the server's reason in its own words (the flag
// was turned off, the draft was locked, the post text changed, the limit of 100 marks): the connection is fine then.
const failureOf = (error, { creating = false } = {}) => {
  if (error?.status === 404 && !creating) return CLEARED
  return [403, 409].includes(error?.status) && error?.code && error?.message ? error.message : NOT_SAVED
}

/**
 * `useMarks(draftId, { enabled, posts, notify, flush })`. `enabled` is false when mark features are not available (the flag is off, the draft is
 * locked or published, a cached copy): then nothing loads and no request is made. `posts` are the posts on screen. `notify(message, tone)`
 * shows a toast. `flush()` saves the editor's pending edits; `createNow` waits for it before its POST. Answers:
 * - `marks`: every mark with its `status` (`ok`, `moved`, `stale` or `gone`) and `post_index`, from `marksOf`;
 * - `create(spec)`: a new mark that shows at once (`spec`: `{ post_id, start, end, quote, kind }`);
 * - `grow(id, { start, end, quote })`: a longer mark that shows at once; its PATCH goes out 400 ms after the last call;
 * - `createNow(spec, { cancelled, keepServerWords })`, `update(id, patch)` and `remove(id)`: the dialog's writes. They wait for the server and answer
 *   `{ ok, status }`. `createNow` first waits for `flush` (a selection made in edit mode may not be saved yet: the server checks the quote
 *   against the saved text), and answers a 409 `stale_text` with "The post changed. Select the text again." (3.4).
 *   `cancelled()` says the dialog was closed: during that save, no POST is sent; while the POST was on the way, the new mark is then
 *   cleared, not shown. `keepServerWords` keeps the server's words for a `stale_text` answer (the split of "Remove word" has no selection to make again).
 *   A `patch` with `start`, `end` and `quote` (the dialog's word buttons) shows the new range once the server has it;
 * - `merge(id, { start, end, quote }, absorb)`: a stroke's join (docs/plans/draft-marks-brush.md 3.5). The keeper `id` shows the joined range
 *   and the marks of `absorb` leave the screen at once; one job of the keeper's queue sends its PATCH (400 ms after the last change, as `grow`)
 *   and then one resolve for every absorbed mark. Two merges close together send every absorbed id;
 * - `clearQuietly(id)`: clears a mark at once with the resolve route, with no toast, and drops it from the list (a half-done split, a cancelled note).
 *   When the resolve fails the mark stays on the screen, the list is read again, and the answer is `false`;
 * - `resolveId(id)`: the current id of a mark made in this session (an optimistic id becomes the server's id when the POST answers).
 * A write that fails puts the mark back to what the server last said, reloads the list and shows a danger toast.
 */
export function useMarks(draftId, { enabled, posts, notify, flush }) {
  const [list, setList] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const confirmed = useRef(new Map()) // id -> the mark as the server last answered
  const cleared = useRef(new Set()) // ids a quiet clear has resolved: an answer read before the resolve may still list them, and `take` drops them
  const queues = useRef(new Map()) // id -> { id, chain, timer, range, absorb, running, dead }
  const aliases = useRef(new Map()) // optimistic id -> server id
  const etag = useRef(null)
  const etagWrites = useRef(0) // `writes` when `etag` was taken: a write since then makes the tag stale, so the poll sends none
  const counter = useRef(0)
  const writes = useRef(0) // counts every write started or ended, so a poll answer that crossed a write can be dropped
  const activity = useRef(0)
  const paused = useRef(false)
  const latest = useRef({})
  useEffect(() => {
    latest.current = { list, notify, draftId, flush }
  })

  const resolveId = useCallback((id) => aliases.current.get(id) ?? id, [])
  const say = (message, tone = 'danger') => latest.current.notify?.(message, tone)
  const busy = () => [...queues.current.values()].some((queue) => queue.timer !== null || queue.running > 0)

  const take = useCallback((answer, tag) => {
    const marks = cleared.current.size ? answer.filter((mark) => !cleared.current.has(mark.id)) : answer
    confirmed.current = new Map(marks.map((mark) => [mark.id, mark]))
    etag.current = tag
    etagWrites.current = writes.current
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
    const done = cleared.current
    return () => {
      stopped = true
      open.forEach((queue) => clearTimeout(queue.timer))
      open.clear()
      renamed.clear()
      confirmed.current = new Map()
      done.clear()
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
        const answer = await marksApi.list(draftId, etagWrites.current === writes.current ? etag.current : null)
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
      queue = { id: key, chain: Promise.resolve(), timer: null, range: null, absorb: new Set(), running: 0, dead: false }
      queues.current.set(key, queue)
    }
    return queue
  }
  const enqueue = (queue, job) => {
    queue.running += 1
    writes.current += 1
    const run = queue.chain.then(() => (queue.dead ? skip(queue) : job())).finally(() => {
      queue.running -= 1
      writes.current += 1
    })
    queue.chain = run.catch(() => {})
    return run
  }
  // A job of a dead queue does not run. Marks a merge left on it (its POST failed) work again and show again; a queue that was itself
  // absorbed has already handed its set on (merge).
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
  // A write failed: the mark goes back to what the server last said (or disappears when it never existed), the list is read again.
  // A mark still being created has its optimistic id; one a poll has dropped since (cleared elsewhere) is not "creating".
  const rollback = (queue, error) => {
    const creating = String(queue.id).startsWith(LOCAL)
    if (error?.status === 404 || creating) forget(queue)
    else setList((marks) => marks.map((mark) => (mark.id === queue.id ? confirmed.current.get(queue.id) : mark)))
    say(failureOf(error, { creating }))
    reload()
  }
  // The server's answer to a change. The range is taken only from the dialog's own change (`range`): a grow tap may have come since a PATCH left.
  const settle = (queue, saved, range = false) => {
    confirmed.current.set(saved.id, saved)
    const next = { kind: saved.kind, note: saved.note, updated_at: saved.updated_at, ...(range && { start: saved.start, end: saved.end, quote: saved.quote }) }
    setList((marks) => marks.map((mark) => (mark.id === queue.id ? { ...mark, ...next } : mark)))
  }

  // A new mark of any kind but `note`: it shows now and is sent now.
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

  // The marks a merge took in, waiting on the keeper's queue: the keeper's PATCH and their resolve are one job, so `busy()` stays true between
  // them and a poll cannot bring them back. A job takes the set with the range it sends (`takeAbsorbed`) and clears it.
  const takeAbsorbed = (queue) => {
    const taken = [...queue.absorb]
    queue.absorb.clear()
    return taken
  }
  // An absorbed mark's queue is done: its server row is cleared (success) or must work again (failure, the list is read again).
  const release = (other) => {
    other.dead = false
    if (queues.current.get(other.id) === other) queues.current.delete(other.id)
  }
  const clearAbsorbed = async (others) => {
    // A POST already on the way finishes first, so its server id is known; a mark whose POST failed has no row and is left out.
    await Promise.all(others.map((other) => other.chain))
    const ids = others.map((other) => other.id).filter((id) => !String(id).startsWith(LOCAL))
    if (ids.length) await marksApi.resolve(latest.current.draftId, ids)
    others.forEach(forget)
  }

  const sendRange = (queue) => {
    const sent = queue.range
    queue.timer = null
    queue.range = null
    return enqueue(queue, async () => {
      // Taken when the job runs: a merge that absorbs this mark meanwhile still hands them on. A newer range waiting goes now, with them.
      const range = queue.range ?? sent
      clearTimeout(queue.timer)
      queue.timer = null
      queue.range = null
      const others = takeAbsorbed(queue)
      try {
        settle(queue, await marksApi.update(latest.current.draftId, queue.id, range))
        if (others.length) await clearAbsorbed(others)
        return { ok: true }
      } catch (error) {
        others.forEach(release)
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

  // A stroke that joins marks (3.5): the keeper shows the joined range, the absorbed marks leave the screen, their own writes stop, and the
  // keeper's queue sends one PATCH and one resolve for all of them (every `merge` before that send adds its ids).
  const merge = (id, range, absorb) => {
    const queue = queueOf(id)
    const gone = absorb.map((other) => queueOf(other)).filter((other) => other !== queue)
    const hidden = new Set([...absorb, ...gone.map((other) => other.id)])
    for (const other of gone) {
      clearTimeout(other.timer)
      other.timer = null
      other.range = null
      other.dead = true
      // A mark that was itself waiting to resolve others hands them on.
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

  // The dialog's writes wait for the server. A change of range that is still waiting for its 400 ms goes out with them.
  const update = (id, patch) => {
    const queue = queueOf(id)
    const body = { ...queue.range, ...patch }
    clearTimeout(queue.timer)
    queue.timer = null
    queue.range = null
    return enqueue(queue, async () => {
      const others = takeAbsorbed(queue)
      try {
        settle(queue, await marksApi.update(latest.current.draftId, queue.id, body), 'start' in patch)
        if (others.length) await clearAbsorbed(others)
        return { ok: true }
      } catch (error) {
        others.forEach(release)
        rollback(queue, error)
        return { ok: false, status: error?.status }
      }
    })
  }

  // Clears a mark at once, with no toast of its own: the resolve route, then the mark leaves the list and `confirmed` (a poll that answered
  // between the POST and the resolve may show it). A resolve that fails leaves the mark on the screen and reads the list again, so the screen is
  // what the server holds (a half-done split then shows both parts, R7 of docs/plans/draft-marks-brush.md). Answers whether the mark was cleared.
  // A cleared id is remembered, so a list read before the resolve that answers after it (the reload of a failed write) does not bring the mark back.
  const clearQuietly = async (id) => {
    try {
      await marksApi.resolve(latest.current.draftId, [id])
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

  const createNow = async (spec, { cancelled = () => false, keepServerWords = false } = {}) => {
    writes.current += 1
    try {
      // The pending edits first (3.4): the quote of a selection is checked against the saved text, so the POST goes after the editor's save.
      await latest.current.flush?.()
      // Cancel came during that save: nothing is saved (3.4), so no POST and nothing to clear.
      if (cancelled()) {
        writes.current += 1
        return { ok: false, cancelled: true }
      }
      const saved = await marksApi.create(latest.current.draftId, spec)
      if (cancelled()) {
        // Cancel came while the POST was on the way: Cancel leaves no mark, so the new one is cleared at once.
        await clearQuietly(saved.id)
        return { ok: false, cancelled: true }
      }
      confirmed.current.set(saved.id, saved)
      // A poll that answered first may already show it.
      setList((marks) => [...marks.filter((mark) => mark.id !== saved.id), saved])
      writes.current += 1
      return { ok: true, mark: saved }
    } catch (error) {
      // The text changed between the selection and the save: 3.4's own words, before the server's (failureOf). `keepServerWords` (the split of
      // "Remove word" has no selection to make again) shows the server's.
      say(error?.code === 'stale_text' && !keepServerWords ? SELECT_AGAIN : failureOf(error, { creating: true }))
      return { ok: false, status: error?.status }
    }
  }

  const remove = (id) => {
    const queue = queueOf(id)
    clearTimeout(queue.timer)
    queue.timer = null
    queue.range = null
    return enqueue(queue, async () => {
      const others = takeAbsorbed(queue) // marks a waiting merge took in go with their keeper
      try {
        await Promise.all(others.map((other) => other.chain))
        const extra = others.map((other) => other.id).filter((other) => !String(other).startsWith(LOCAL))
        await marksApi.resolve(latest.current.draftId, [queue.id, ...extra])
        others.forEach(forget)
        forget(queue)
        say('Mark removed', 'neutral')
        return { ok: true }
      } catch (error) {
        // The marks a waiting merge took in were hidden: they work again, and the list is read again so they show.
        others.forEach(release)
        if (others.length) reload()
        say(failureOf(error))
        return { ok: false, status: error?.status }
      }
    })
  }

  const marks = useMemo(() => marksOf(posts, list), [posts, list])
  return { marks, loaded, create, grow, merge, createNow, clearQuietly, update, remove, resolveId, reload }
}
