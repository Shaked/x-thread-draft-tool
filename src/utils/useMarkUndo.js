import { useLayoutEffect, useRef, useState } from 'react'

const rangeOf = ({ start, end, quote }) => ({ start, end, quote })
const sameRange = (mark, range) => mark.start === range.start && mark.end === range.end && mark.quote === range.quote

function undoable(action, mark) {
  if (!mark || mark.clearing || mark.failed || mark.status === 'gone' || mark.status === 'stale') return false
  if (action.kind !== mark.kind || action.note !== (mark.note ?? '')) return false
  return !action.range || sameRange(mark, action.range)
}

export default function useMarkUndo(store, draftId, enabled) {
  const [last, setLast] = useState(null)
  const [busy, setBusy] = useState(false)
  const generation = useRef({ value: 0 })
  const key = enabled ? draftId : null
  const [previous, setPrevious] = useState(key)
  if (previous !== key) {
    setPrevious(key)
    setLast(null)
    setBusy(false)
  }

  useLayoutEffect(() => {
    const session = generation.current
    return () => { session.value++ }
  }, [key])

  const clear = () => {
    generation.current.value++
    setLast(null)
    setBusy(false)
  }

  function record(action) {
    generation.current.value++
    setLast(action)
    setBusy(false)
  }

  function remember(id, range, absorbed = []) {
    const prior = store.marks.find(mark => mark.id === store.resolveId(id))
    if (!prior) return clear()
    const others = store.marks.filter(mark => absorbed.includes(mark.id))
    const restore = others.length ? {
      request_id: crypto.randomUUID(),
      ranges: [prior, ...others].map(({ start, end }) => ({ start, end }))
    } : null
    record({ id, kind: prior.kind, note: prior.note ?? '', range, before: rangeOf(prior), restore })
  }

  const current = last && store.marks.find(mark => mark.id === store.resolveId(last.id))
  const canUndo = Boolean(last && undoable(last, current))

  async function undo() {
    if (!canUndo || busy) return
    const operation = generation.current.value
    if (last.media) {
      store.media.clear(current)
      clear()
      return
    }
    setBusy(true)
    const result = last.before
      ? await store.restoreRange(current.id, last)
      : await store.remove(current.id, { inline: true })
    if (operation !== generation.current.value) return
    if (result.ok) clear()
    else {
      setBusy(false)
      store.notify(result.message || 'Could not undo the mark. Try again.', 'danger')
    }
  }

  return {
    ...store,
    undo, canUndo, undoing: busy,
    create(spec) {
      const id = store.create(spec)
      record({ id, kind: spec.kind, note: '', range: rangeOf(spec) })
    },
    async createNow(spec, options) {
      clear()
      const operation = generation.current.value
      const result = await store.createNow(spec, options)
      if (operation === generation.current.value && result.ok) {
        const { id, kind, note } = result.mark
        record({ id, kind, note: note ?? '', range: rangeOf(result.mark) })
      }
      return result
    },
    grow(id, range) {
      remember(id, range)
      store.grow(id, range)
    },
    merge(id, range, absorbed) {
      remember(id, range, absorbed)
      store.merge(id, range, absorbed)
    },
    update(...args) {
      clear()
      return store.update(...args)
    },
    remove(...args) {
      clear()
      return store.remove(...args)
    },
    media: {
      ...store.media,
      add(...args) {
        const mark = store.media.add(...args)
        record({ id: mark.id, kind: mark.kind, note: mark.note ?? '', media: true })
      },
      change(...args) {
        clear()
        store.media.change(...args)
      },
      clear(...args) {
        clear()
        store.media.clear(...args)
      }
    }
  }
}
