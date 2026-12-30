import { useEffect, useRef, useState } from 'react'
import { marksOf } from './markAnchor'
import { DIAGRAM_DEFAULTS } from './markKinds'

export function useMediaRequests(store, posts, draftId, enabled) {
  const waiting = useRef(new Map())
  const [pending, setPending] = useState([])

  useEffect(() => {
    const jobs = waiting.current
    return () => {
      jobs.clear()
      setPending([])
    }
  }, [draftId, enabled])

  function show() {
    setPending([...waiting.current.values()].map((job) => ({
      ...job.mark,
      saving: job.running,
      failed: !job.running && job.error,
      clearing: job.clear
    })))
  }

  async function send(job, patch) {
    if (job.create) return store.createNow(job.create, { inline: true })
    if (job.clear) return store.remove(job.mark.id, { inline: true, as: job.as })
    return store.update(job.mark.id, patch, { inline: true })
  }

  function failed(job, result, clearing, creating, patch) {
    job.error = result.message
    if (creating && result.status >= 400 && result.status < 500) job.rejected = true
    if (!clearing && job.clear && !job.rejected) return true
    if ((job.clear && job.rejected) || (!creating && result.status === 404)) waiting.current.delete(job.mark.id)
    else if (!clearing && !creating) job.patch = { ...patch, ...job.patch }
    return false
  }

  function run(job) {
    if (job.running) return show()
    job.done = save(job)
  }

  async function save(job) {
    const { id } = job.mark
    job.running = true
    show()
    while (waiting.current.get(id) === job) {
      const patch = job.patch
      job.patch = null
      if (!job.clear && !job.create && !patch) {
        waiting.current.delete(id)
        break
      }
      const requestedClear = job.clear
      const creating = job.create
      const result = await send(job, patch)
      if (creating && patch) job.patch = { ...patch, ...job.patch }
      if (!result.ok) {
        if (failed(job, result, requestedClear, creating, patch)) continue
        break
      }
      if (requestedClear && !creating) {
        waiting.current.delete(id)
        break
      }
      job.create = null
    }
    job.running = false
    show()
  }

  function add({ post_id, target, quote }, kind, note = '') {
    const id = crypto.randomUUID()
    const options = kind === 'diagram' ? DIAGRAM_DEFAULTS : null
    const mark = { id, post_id, target, quote, kind, note, options }
    const create = { post_id, target, kind, note, request_id: id, ...(target !== 'post' && { [target]: quote }), ...(options && { options }) }
    const job = { mark, create }
    waiting.current.set(id, job)
    run(job)
    return mark
  }

  function change(mark, patch) {
    const job = waiting.current.get(mark.id) ?? { mark }
    if (job.clear) return
    job.patch = { ...job.patch, ...patch }
    job.mark = { ...job.mark, ...patch }
    waiting.current.set(mark.id, job)
    run(job)
  }

  function clear(mark, as) {
    const job = waiting.current.get(mark.id) ?? { mark }
    if (job.rejected) {
      waiting.current.delete(mark.id)
      return show()
    }
    job.clear = true
    job.as = as
    waiting.current.set(mark.id, job)
    run(job)
  }

  function retry(mark) {
    const job = waiting.current.get(mark.id)
    if (job) {
      job.rejected = false
      run(job)
    }
  }

  async function waitForRequests() {
    let jobs = [...waiting.current.values()]
    while (jobs.some(job => job.running)) {
      await Promise.all(jobs.filter(job => job.running).map(job => job.done))
      jobs = [...waiting.current.values()]
    }
    return jobs.length === 0
  }

  const ids = new Set(pending.map((mark) => mark.id))
  const marks = pending.length ? marksOf(posts, [...store.marks.filter((mark) => !ids.has(mark.id)), ...pending]) : store.marks
  return { marks, media: { add, change, clear, retry }, waitForRequests }
}
