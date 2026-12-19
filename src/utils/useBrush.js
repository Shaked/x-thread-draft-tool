// The finger (or mouse, or pen) brush of mark mode (docs/plans/draft-marks-brush.md 3.2 and 3.3). It reads pointer events on the mark view's root
// and answers the range of the stroke while it runs; the rules for what that range does are pure (`markStroke.js`) and the writes are the
// caller's (`onLift`). Direction-neutral (I-B10): "sideways" is an absolute distance, and the range's order comes from text offsets only.
import { useEffect, useRef, useState } from 'react'
import { strokeRange } from './markStroke'

// A stroke begins at the first move this far (px) from where the pointer went down, and a touch or pen must then be at least SIDEWAYS times as
// far sideways as up or down (3.3). Starting values: a change after the phone try is a deviation line.
export const START_PX = 12
export const SIDEWAYS = 2

const wordOf = (element) => {
  const spot = element?.closest?.('[data-start]')
  return spot ? { start: Number(spot.dataset.start), end: Number(spot.dataset.end), post: spot.closest('[data-post]')?.dataset.post } : null
}
const sameRange = (a, b) => a === b || (a && b && a.postId === b.postId && a.range.start === b.range.start && a.range.end === b.range.end)
const attempt = (fn) => {
  try {
    fn()
  } catch {
    // A pointer that is already gone has no capture to set or release.
  }
}

/**
 * `useBrush({ enabled, rootRef, posts, onLift })`. With `enabled`, listens on `rootRef.current` and answers `stroke`: `null`, or
 * `{ postId, range: { start, end } }` while a stroke runs, from the first word to the word under the finger (`strokeRange`). `onLift({ postId,
 * range })` is called once when the finger lifts after a stroke that has a range. `posts` are `[{ id, text }]`. A cancel (`pointercancel`, a
 * second pointer, Escape, the page hidden, `enabled` going false) leaves nothing and calls nothing (I-B4). Nothing listens when `enabled` is false.
 */
export function useBrush({ enabled, rootRef, posts, onLift }) {
  const [stroke, setStroke] = useState(null)
  const latest = useRef({ posts, onLift })
  useEffect(() => {
    latest.current = { posts, onLift }
  })

  useEffect(() => {
    const root = rootRef.current
    if (!enabled || !root) return undefined
    // `gesture`: the one pointer being followed. phase `down` (might be a tap), `stroke` (painting), or `dead` (a touch that did not start
    // sideways: it paints nothing until it lifts). `range` is the last range that fitted the mark limit.
    let gesture = null
    let swallow = false
    const touchGuards = new Set()

    const textOf = (postId) => latest.current.posts.find((post) => post.id === postId)?.text
    const reset = () => {
      if (gesture?.frame) cancelAnimationFrame(gesture.frame)
      if (gesture?.captured) attempt(() => root.releasePointerCapture(gesture.id))
      gesture = null
      setStroke(null)
    }

    // The word under the finger, once per frame. A point outside the post, between lines or under a bar gives nothing: the stroke keeps its word.
    const follow = () => {
      if (!gesture) return
      gesture.frame = 0
      const word = wordOf(document.elementFromPoint(gesture.x, gesture.y))
      if (word && word.post === gesture.postId) {
        gesture.first ??= word
        gesture.current = word
      }
      if (!gesture.first) return
      const range = strokeRange(textOf(gesture.postId), gesture.first, gesture.current ?? gesture.first)
      if (!range) return
      gesture.range = range
      const next = { postId: gesture.postId, range }
      setStroke((now) => (sameRange(now, next) ? now : next))
    }

    const onDown = (event) => {
      swallow = false
      // A second pointer (not the primary one): leave the pinch to the browser. Judged by `isPrimary`, so a touch whose pointerup was never seen
      // does not make the next real touch count as a second one.
      if (!event.isPrimary) {
        if (gesture) reset()
        return undefined
      }
      if (event.pointerType === 'mouse' && event.button !== 0) return undefined
      const text = event.target.closest?.('.marked-text')
      const postId = text?.closest('[data-post]')?.dataset.post
      if (gesture) reset()
      if (!postId) return undefined
      const word = wordOf(event.target)
      gesture = { id: event.pointerId, type: event.pointerType, postId, x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, phase: 'down', first: word?.post === postId ? word : null, current: null, range: null, frame: 0, captured: false }
      return undefined
    }

    const onMove = (event) => {
      if (!gesture || event.pointerId !== gesture.id || gesture.phase === 'dead') return
      if (gesture.type === 'mouse' && event.buttons === 0) return reset() // the button went up where nothing saw it
      gesture.x = event.clientX
      gesture.y = event.clientY
      if (gesture.phase === 'down') {
        const dx = Math.abs(event.clientX - gesture.x0)
        const dy = Math.abs(event.clientY - gesture.y0)
        if (Math.hypot(dx, dy) < START_PX) return
        if (gesture.type !== 'mouse' && dx < SIDEWAYS * dy) {
          gesture.phase = 'dead'
          return
        }
        gesture.phase = 'stroke'
        // Capture only now, before the first preview render: a capture at pointerdown would send a tap's click to the root, not to the word.
        attempt(() => root.setPointerCapture(event.pointerId))
        gesture.captured = true
      }
      if (!gesture.frame) gesture.frame = requestAnimationFrame(follow)
    }

    const onUp = (event) => {
      if (!gesture || event.pointerId !== gesture.id) return
      const { phase, postId } = gesture
      if (phase === 'stroke') {
        gesture.x = event.clientX
        gesture.y = event.clientY
        cancelAnimationFrame(gesture.frame)
        follow()
        const { range } = gesture
        swallow = true
        reset()
        if (range) latest.current.onLift({ postId, range })
      } else {
        reset()
      }
    }

    const onCancel = (event) => {
      if (gesture && event.pointerId === gesture.id) reset()
    }
    const onKey = (event) => {
      swallow = false // a key press is not the click of a stroke
      if (event.key === 'Escape' && gesture?.phase === 'stroke') reset()
    }
    const onHidden = () => {
      if (document.hidden && gesture) reset()
    }
    // The click a browser may send after a stroke lands on the root (the capture target): the first pointer click is ignored; the next pointerdown or
    // key press resets that. A touch stroke sends no click at all, so a click with `detail === 0` (a key, a screen reader) is never swallowed.
    const onClick = (event) => {
      if (!swallow) return
      swallow = false
      if (event.detail === 0) return
      event.stopPropagation()
      event.preventDefault()
    }
    const onContext = (event) => event.preventDefault()

    // Touch events keep the node a touch started on for the whole touch, and the first preview render can replace that node, so a listener on the
    // root alone stops hearing it. The same rule is listened for on the touchstart target, and removed when that touch ends (3.2).
    const guard = (event) => {
      if (gesture?.phase === 'stroke' && event.cancelable) event.preventDefault()
    }
    const onTouchStart = (event) => {
      const node = event.target
      const done = () => {
        node.removeEventListener('touchmove', guard)
        node.removeEventListener('touchend', done)
        node.removeEventListener('touchcancel', done)
        touchGuards.delete(done)
      }
      node.addEventListener('touchmove', guard, { passive: false })
      node.addEventListener('touchend', done)
      node.addEventListener('touchcancel', done)
      touchGuards.add(done)
    }

    root.addEventListener('pointerdown', onDown)
    root.addEventListener('pointermove', onMove)
    root.addEventListener('pointerup', onUp)
    root.addEventListener('pointercancel', onCancel)
    root.addEventListener('click', onClick, true)
    root.addEventListener('contextmenu', onContext)
    root.addEventListener('touchstart', onTouchStart, { passive: true })
    root.addEventListener('touchmove', guard, { passive: false })
    document.addEventListener('keydown', onKey)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      root.removeEventListener('pointerdown', onDown)
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointerup', onUp)
      root.removeEventListener('pointercancel', onCancel)
      root.removeEventListener('click', onClick, true)
      root.removeEventListener('contextmenu', onContext)
      root.removeEventListener('touchstart', onTouchStart)
      root.removeEventListener('touchmove', guard)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('visibilitychange', onHidden)
      ;[...touchGuards].forEach((done) => done())
      if (gesture) reset()
    }
  }, [enabled, rootRef])

  return enabled ? stroke : null
}
