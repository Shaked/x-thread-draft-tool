import { KeyboardSensor } from '@dnd-kit/core'

const steps = { ArrowUp: -1, ArrowDown: 1 }

export default class PostKeyboardSensor {
  static activators = KeyboardSensor.activators
  autoScrollEnabled = false

  constructor({ active, event, options, context, onStart, onMove, onEnd, onCancel }) {
    const { ids, destination } = options
    const handle = event.target
    const page = handle.ownerDocument
    const view = page.defaultView
    const initialScroll = view.scrollY
    const controller = new AbortController()
    const { signal } = controller
    let index = ids.indexOf(active)

    const finish = (action) => {
      controller.abort()
      action()
    }
    const cancel = () => finish(onCancel)
    const key = (e) => {
      if (e.code === 'Escape') {
        e.preventDefault()
        cancel()
      } else if (['Space', 'Enter', 'Tab'].includes(e.code)) {
        e.preventDefault()
        finish(onEnd)
      } else if (steps[e.code]) {
        e.preventDefault()
        const next = index + steps[e.code]
        const from = context.current.droppableRects.get(active)
        const to = context.current.droppableRects.get(ids[next])
        if (!to || !from) return
        index = next
        destination.current.id = ids[next]
        const distance = to.top - from.top
        const top = page.querySelector('.draft-editor .ui-page-header--sticky')?.getBoundingClientRect().bottom ?? 0
        const bar = page.querySelector('.app-bar')
        const bottom = bar && view.getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : view.innerHeight
        const delta = Math.min(to.top - top, Math.max(0, to.bottom - bottom))
        if (delta) view.scrollBy({ top: delta, behavior: 'instant' })
        onMove({ x: 0, y: distance - (view.scrollY - initialScroll) })
      }
    }

    destination.current = { id: active, controller }
    page.addEventListener('keydown', key, { signal, capture: true })
    handle.addEventListener('blur', cancel, { signal })
    view.addEventListener('resize', cancel, { signal })
    page.addEventListener('visibilitychange', cancel, { signal })
    view.addEventListener('blur', cancel, { signal })
    onStart({ x: 0, y: 0 })
  }
}
