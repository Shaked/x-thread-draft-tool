// The finger brush's pointer handling (docs/plans/draft-marks-brush.md 3.2 and 3.3), with synthetic pointer events. jsdom 29 has `PointerEvent`
// but no `setPointerCapture`, `releasePointerCapture` or `document.elementFromPoint`, so this test stubs all three. Animation frames are run by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { START_PX, SIDEWAYS, useBrush } from '../../src/utils/useBrush.js'
import { tokensOf } from '../../src/utils/markWords.js'

const POSTS = [
  { id: 'a', text: 'one two three four five' },
  { id: 'b', text: 'other post here' },
  { id: 'long', text: 'x '.repeat(600).trim() }
]
const spanHtml = (token, text) => {
  const shown = text.slice(token.from, token.to)
  return token.start === null ? shown : `<span data-start="${token.start}" data-end="${token.end}">${shown}</span>`
}
const postHtml = ({ id, text }) => `<div data-post="${id}"><p class="marked-text">${tokensOf(text).map((token) => spanHtml(token, text)).join('')}</p></div>`

let root
let rootRef
let frames
let spots
let capture
const flush = () => act(() => { const run = frames.splice(0); run.forEach((callback) => callback()) })

beforeEach(() => {
  document.body.innerHTML = ''
  root = document.createElement('div')
  root.innerHTML = POSTS.map(postHtml).join('') + '<header id="bar">bar</header>'
  document.body.append(root)
  rootRef = { current: root } // one object for the whole test, as a ref is: a new one each render would restart the hook's effect
  frames = []
  spots = new Map()
  capture = vi.fn()
  root.setPointerCapture = capture
  root.releasePointerCapture = vi.fn()
  document.elementFromPoint = (x) => spots.get(x) ?? null
  vi.stubGlobal('requestAnimationFrame', (callback) => frames.push(callback))
  vi.stubGlobal('cancelAnimationFrame', (id) => { frames[id - 1] = () => {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete document.elementFromPoint
})

const word = (post, text) => {
  const start = POSTS.find((candidate) => candidate.id === post).text.indexOf(text)
  return root.querySelector(`[data-post="${post}"] [data-start="${start}"][data-end="${start + text.length}"]`)
}
const X0 = 1000
const Y0 = 500
// The element the pointer is over once it has moved `dx` sideways from where it went down.
const over = (element, dx) => { spots.set(X0 + dx, element); return X0 + dx }
const pointer = (type, target, init = {}) => {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: X0, clientY: Y0, ...init })
  act(() => { target.dispatchEvent(event) })
  return event
}

function start(props = {}) {
  const onLift = vi.fn()
  const view = renderHook((current) => useBrush({ enabled: true, rootRef, posts: POSTS, onLift, ...current }), { initialProps: props })
  return { ...view, onLift }
}
const range = (post, text) => {
  const from = POSTS.find((candidate) => candidate.id === post).text.indexOf(text)
  return { start: from, end: from + text.length }
}

describe('constants', () => {
  it('starts at 12 px, and a touch must be twice as far sideways as up or down', () => {
    expect([START_PX, SIDEWAYS]).toEqual([12, 2])
  })
})

describe('listeners', () => {
  it('adds none while the brush is off, and removes them when it goes off', () => {
    const add = vi.spyOn(root, 'addEventListener')
    const remove = vi.spyOn(root, 'removeEventListener')
    const { rerender } = start({ enabled: false })
    expect(add).not.toHaveBeenCalled()
    rerender({ enabled: true })
    expect(add).toHaveBeenCalled()
    rerender({ enabled: false })
    expect(remove.mock.calls.map(([name]) => name)).toEqual(expect.arrayContaining(['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchmove']))
  })
})

describe('when a stroke begins', () => {
  it('does not begin within 12 px', () => {
    const { result, onLift } = start()
    pointer('pointerdown', word('a', 'two'))
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 11) })
    flush()
    expect(result.current).toBeNull()
    expect(capture).not.toHaveBeenCalled()
    pointer('pointerup', root, { clientX: X0 + 11 })
    expect(onLift).not.toHaveBeenCalled()
  })

  it.each([14, -14])('begins at 12 px sideways for a touch, to the %i side alike', (dx) => {
    const { result, onLift } = start()
    pointer('pointerdown', word('a', 'two'))
    pointer('pointermove', root, { clientX: over(word('a', 'two'), dx) })
    flush()
    expect(result.current).toEqual({ postId: 'a', range: range('a', 'two') })
    pointer('pointerup', root, { clientX: X0 + dx })
    expect(onLift).toHaveBeenCalledWith({ postId: 'a', range: range('a', 'two') })
    expect(result.current).toBeNull()
  })

  it('begins for a mouse in any direction, and a touch dropped when it goes up or down', () => {
    const mouse = start()
    pointer('pointerdown', word('a', 'two'), { pointerType: 'mouse' })
    pointer('pointermove', root, { pointerType: 'mouse', clientY: Y0 + 14 })
    spots.set(X0, word('a', 'two'))
    flush()
    expect(mouse.result.current).toEqual({ postId: 'a', range: range('a', 'two') })
    pointer('pointerup', root, { pointerType: 'mouse', clientY: Y0 + 14 })
    expect(mouse.onLift).toHaveBeenCalledTimes(1)

    const touch = start()
    pointer('pointerdown', word('a', 'two'))
    pointer('pointermove', root, { clientY: Y0 + 14 })
    spots.set(X0, word('a', 'two'))
    flush()
    expect(touch.result.current).toBeNull()
  })

  it('drops a touch that is 12 px away and less than twice as far sideways as up or down, whatever it does next', () => {
    const { result, onLift } = start()
    pointer('pointerdown', word('a', 'two'))
    // 14 sideways and 10 up: a diagonal start (2 * 10 > 14).
    pointer('pointermove', root, { clientX: over(word('a', 'two'), 14), clientY: Y0 - 10 })
    pointer('pointermove', root, { clientX: over(word('a', 'five'), 200), clientY: Y0 })
    flush()
    expect(result.current).toBeNull()
    expect(capture).not.toHaveBeenCalled()
    pointer('pointerup', root, { clientX: X0 + 200 })
    expect(onLift).not.toHaveBeenCalled()
  })

  it('sets the pointer capture once, at the move where the stroke begins, never at pointerdown', () => {
    start()
    pointer('pointerdown', word('a', 'two'))
    expect(capture).not.toHaveBeenCalled()
    pointer('pointermove', root, { clientX: over(word('a', 'two'), 5) })
    expect(capture).not.toHaveBeenCalled()
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 30) })
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledWith(1)
    pointer('pointermove', root, { clientX: over(word('a', 'four'), 60) })
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('leaves a tap to its click: the click goes to the word, nothing is captured or swallowed', () => {
    const { onLift } = start()
    const seen = []
    document.body.addEventListener('click', (event) => seen.push(event.target))
    pointer('pointerdown', word('a', 'two'))
    pointer('pointerup', word('a', 'two'))
    act(() => { word('a', 'two').click() })
    expect(capture).not.toHaveBeenCalled()
    expect(onLift).not.toHaveBeenCalled()
    expect(seen).toEqual([word('a', 'two')])
  })

  it('does nothing for another mouse button, or for a touch outside the text', () => {
    const { result } = start()
    pointer('pointerdown', word('a', 'two'), { pointerType: 'mouse', button: 2 })
    pointer('pointermove', root, { pointerType: 'mouse', clientX: over(word('a', 'three'), 30) })
    flush()
    expect(result.current).toBeNull()
    pointer('pointerdown', root.querySelector('#bar'))
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 30) })
    flush()
    expect(result.current).toBeNull()
  })
})

describe('the range while the finger moves', () => {
  it('follows the finger, shrinks back, and turns round past the first word', () => {
    const { result, onLift } = start()
    pointer('pointerdown', word('a', 'three'))
    pointer('pointermove', root, { clientX: over(word('a', 'four'), 20) })
    flush()
    expect(result.current.range).toEqual({ start: range('a', 'three').start, end: range('a', 'four').end })
    pointer('pointermove', root, { clientX: over(word('a', 'five'), 40) })
    flush()
    expect(result.current.range).toEqual({ start: range('a', 'three').start, end: range('a', 'five').end })
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 60) })
    flush()
    expect(result.current.range).toEqual(range('a', 'three'))
    pointer('pointermove', root, { clientX: over(word('a', 'one'), 80) })
    flush()
    expect(result.current.range).toEqual({ start: 0, end: range('a', 'three').end })
    pointer('pointerup', root, { clientX: X0 + 80 })
    expect(onLift).toHaveBeenCalledWith({ postId: 'a', range: { start: 0, end: range('a', 'three').end } })
  })

  it('reads the position once a frame: the lift reads the last point even before the frame ran', () => {
    const { onLift } = start()
    pointer('pointerdown', word('a', 'one'))
    pointer('pointermove', root, { clientX: over(word('a', 'two'), 20) })
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 40) })
    expect(frames).toHaveLength(1)
    pointer('pointerup', root, { clientX: X0 + 40 })
    expect(onLift).toHaveBeenCalledWith({ postId: 'a', range: { start: 0, end: range('a', 'three').end } })
  })

  it('takes the first word it reaches when the finger came down between two lines', () => {
    const { result } = start()
    pointer('pointerdown', root.querySelector('[data-post="a"] .marked-text'))
    pointer('pointermove', root, { clientX: over(word('a', 'two'), 20) })
    flush()
    expect(result.current.range).toEqual(range('a', 'two'))
    pointer('pointermove', root, { clientX: over(word('a', 'four'), 40) })
    flush()
    expect(result.current.range).toEqual({ start: range('a', 'two').start, end: range('a', 'four').end })
  })

  it('a space counts as the word before it', () => {
    const { result } = start()
    const space = word('a', 'one').nextElementSibling
    expect(space.textContent).toBe(' ')
    pointer('pointerdown', word('a', 'one'))
    pointer('pointermove', root, { clientX: over(space, 20) })
    flush()
    expect(result.current.range).toEqual(range('a', 'one'))
  })

  it('ignores another post and a point under the header: the stroke keeps its word', () => {
    const { result } = start()
    pointer('pointerdown', word('a', 'two'))
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 20) })
    flush()
    const kept = { start: range('a', 'two').start, end: range('a', 'three').end }
    expect(result.current.range).toEqual(kept)
    pointer('pointermove', root, { clientX: over(word('b', 'post'), 40) })
    flush()
    expect(result.current.range).toEqual(kept)
    pointer('pointermove', root, { clientX: over(root.querySelector('#bar'), 60) })
    flush()
    expect(result.current.range).toEqual(kept)
    pointer('pointermove', root, { clientX: 5 }) // nothing under the finger at all
    flush()
    expect(result.current.range).toEqual(kept)
  })

  it('stops at 1000 units: the preview stays at the last range that fit', () => {
    const { result, onLift } = start()
    const long = POSTS[2].text
    const at = (offset) => root.querySelector(`[data-post="long"] [data-start="${offset}"]`)
    pointer('pointerdown', at(0))
    pointer('pointermove', root, { clientX: over(at(998), 20) })
    flush()
    expect(result.current.range).toEqual({ start: 0, end: 999 })
    pointer('pointermove', root, { clientX: over(at(1100), 40) })
    flush()
    expect(result.current.range).toEqual({ start: 0, end: 999 })
    pointer('pointerup', root, { clientX: X0 + 40 })
    expect(onLift).toHaveBeenCalledWith({ postId: 'long', range: { start: 0, end: 999 } })
    expect(long.length).toBeGreaterThan(1000)
  })
})

describe('what cancels a stroke (I-B4)', () => {
  const running = () => {
    const view = start()
    pointer('pointerdown', word('a', 'two'))
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 20) })
    flush()
    expect(view.result.current).not.toBeNull()
    return view
  }
  const noWrite = ({ result, onLift }) => {
    expect(result.current).toBeNull()
    pointer('pointermove', root, { clientX: over(word('a', 'five'), 60) })
    flush()
    pointer('pointerup', root, { clientX: X0 + 60 })
    expect(result.current).toBeNull()
    expect(onLift).not.toHaveBeenCalled()
  }

  it('pointercancel', () => {
    const view = running()
    pointer('pointercancel', root)
    noWrite(view)
  })

  it('a second pointer', () => {
    const view = running()
    pointer('pointerdown', word('a', 'five'), { pointerId: 2, isPrimary: false, clientX: 50 })
    noWrite(view)
  })

  it('a touch whose pointerup was never seen does not make the next real touch a second pointer', () => {
    const view = start()
    pointer('pointerdown', word('a', 'one'), { pointerId: 1 }) // never lifted
    pointer('pointerdown', word('a', 'two'), { pointerId: 2, isPrimary: true })
    pointer('pointermove', root, { pointerId: 2, clientX: over(word('a', 'three'), 20) })
    flush()
    expect(view.result.current).toEqual({ postId: 'a', range: { start: range('a', 'two').start, end: range('a', 'three').end } })
  })

  it('Escape', () => {
    const view = running()
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    noWrite(view)
  })

  it('the page becoming hidden', () => {
    const view = running()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    delete document.hidden
    noWrite(view)
  })

  it('mark features stopping (the hook going off)', () => {
    const view = running()
    view.rerender({ enabled: false })
    noWrite(view)
  })

  it('a mouse that went up where nothing saw it', () => {
    const view = start()
    pointer('pointerdown', word('a', 'two'), { pointerType: 'mouse' })
    pointer('pointermove', root, { pointerType: 'mouse', buttons: 0, clientX: over(word('a', 'three'), 20) })
    flush()
    expect(view.result.current).toBeNull()
  })
})

describe('the click after a stroke', () => {
  const stroke = () => {
    const view = start()
    pointer('pointerdown', word('a', 'two'))
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 20) })
    pointer('pointerup', root, { clientX: X0 + 20 })
    return view
  }

  // A click from a pointer has `detail` 1 or more; a click from a key or a screen reader has 0.
  const pointerClick = (target) => act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })) })
  const keyClick = (target) => act(() => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 })) })

  it('is swallowed once, before React or any other handler below the root sees it', () => {
    const seen = []
    document.body.addEventListener('click', (event) => seen.push(event.target))
    stroke()
    pointerClick(root)
    expect(seen).toEqual([])
    pointerClick(word('a', 'two'))
    expect(seen).toEqual([word('a', 'two')])
  })

  it('never swallows a keyboard or screen-reader click (detail 0): a touch stroke makes no click, so the flag stays armed', () => {
    const row = document.createElement('button')
    root.append(row)
    const seen = []
    row.addEventListener('click', () => seen.push('row'))
    stroke() // a touch stroke, and no click follows
    keyClick(row) // Enter or Space on a marks list row
    expect(seen).toEqual(['row'])
    pointerClick(row) // the flag was cleared by that click: a pointer click is not swallowed either
    expect(seen).toEqual(['row', 'row'])
  })

  it('is cleared by a key press, so the next pointer click is not lost', () => {
    const row = document.createElement('button')
    root.append(row)
    const seen = []
    row.addEventListener('click', () => seen.push('row'))
    stroke()
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })) })
    pointerClick(row)
    expect(seen).toEqual(['row'])
  })

  it('is reset by the next pointerdown, so a real tap is never lost', () => {
    const seen = []
    document.body.addEventListener('click', (event) => seen.push(event.target))
    stroke()
    pointer('pointerdown', word('a', 'four'))
    pointer('pointerup', word('a', 'four'))
    act(() => { word('a', 'four').click() })
    expect(seen).toEqual([word('a', 'four')])
  })

  it('is not swallowed after a cancel (no click comes)', () => {
    const seen = []
    document.body.addEventListener('click', (event) => seen.push(event.target))
    start()
    pointer('pointerdown', word('a', 'two'))
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 20) })
    pointer('pointercancel', root)
    act(() => { word('a', 'two').click() })
    expect(seen).toEqual([word('a', 'two')])
  })
})

describe('the touchmove guard (3.2)', () => {
  const touch = (type, target) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    act(() => { target.dispatchEvent(event) })
    return event
  }

  it('prevents the scroll only while a stroke runs', () => {
    start()
    const target = word('a', 'two')
    touch('touchstart', target)
    pointer('pointerdown', target)
    expect(touch('touchmove', target).defaultPrevented, 'a touch that may still be a tap or a scroll').toBe(false)
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 20) })
    expect(touch('touchmove', target).defaultPrevented, 'a stroke runs').toBe(true)
    pointer('pointerup', root, { clientX: X0 + 20 })
    touch('touchend', target)
    expect(touch('touchmove', target).defaultPrevented, 'the stroke is over').toBe(false)
  })

  it('does nothing for a touch that did not start sideways (it is dropped, and scrolling is not held back)', () => {
    start()
    const target = word('a', 'two')
    touch('touchstart', target)
    pointer('pointerdown', target)
    pointer('pointermove', root, { clientY: Y0 - 30, clientX: over(word('a', 'two'), 3) })
    expect(touch('touchmove', target).defaultPrevented).toBe(false)
  })

  it('still prevents on a touchmove sent to the touchstart target after a re-render took it out of the document', () => {
    start()
    const target = word('a', 'two')
    touch('touchstart', target)
    pointer('pointerdown', target)
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 20) })
    target.remove() // the first preview render replaced this span
    expect(target.isConnected).toBe(false)
    expect(touch('touchmove', target).defaultPrevented, 'the root no longer hears it; the target does').toBe(true)
    touch('touchend', target)
    expect(touch('touchmove', target).defaultPrevented, 'its listener was removed at touchend').toBe(false)
  })

  it('removes the target listener at touchcancel too', () => {
    start()
    const target = word('a', 'two')
    touch('touchstart', target)
    pointer('pointerdown', target)
    pointer('pointermove', root, { clientX: over(word('a', 'three'), 20) })
    target.remove()
    touch('touchcancel', target)
    expect(touch('touchmove', target).defaultPrevented).toBe(false)
  })
})

describe('the context menu', () => {
  it('is prevented over the text while the brush is on (a long press on Android)', () => {
    start()
    const event = new Event('contextmenu', { bubbles: true, cancelable: true })
    act(() => { word('a', 'two').dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
  })
})
