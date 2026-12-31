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
  const [pending, setPending] = useState([])
  const generation = useRef({ value: 0 })
  const key = enabled ? draftId : null
  const [previous, setPrevious] = useState(key)
  if (previous !== key) {
    setPrevious(key)
    setLast(null)
    setPending([])
  }

  useLayoutEffect(() => {
    const session = generation.current
    return () => { session.value++ }
  }, [key])

  const clear = () => {
    generation.current.value++
    setLast(null)
  }

  function record(action) {
    generation.current.value++
    setLast(action)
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
  const undoPending = postId => pending.some(mark => mark.post_id === postId)
  const undoing = current && undoPending(current.post_id)

  async function undo() {
    if (!canUndo || undoing) return
    const operation = generation.current.value
    if (last.media) {
      store.media.clear(current, 'cleanup')
      clear()
      return
    }
    setPending(active => [...active, current])
    const result = last.before
      ? await store.restoreRange(current.id, last)
      : await store.remove(current.id, { inline: true, as: 'cleanup' })
    setPending(active => active.filter(mark => mark !== current))
    if (operation !== generation.current.value) return
    if (result.ok) clear()
    else store.notify(result.message || 'Could not undo the mark. Try again.', 'danger')
  }

  return {
    ...store,
    undo, canUndo, undoing, undoPending,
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
    // Undo would clear a reopened mark for good, as if it had just been made.
    reopen(...args) {
      clear()
      return store.reopen(...args)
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
