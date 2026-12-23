// The brush in the real mark view (docs/plans/draft-marks-brush.md 3.3, 3.4 and I-B9): the preview is the stroke's outcome already applied, so the markup
// under the finger equals the markup after the lift. Pointer events are synthetic; jsdom has no `elementFromPoint`, `setPointerCapture` or layout,
// so a stub finds the word at an offset of a post in the document as it is at that moment.
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import MarkView from '../../src/components/MarkView.jsx'
import { MarksContext } from '../../src/utils/marksContext.js'

const POSTS = [{ id: 'p1', text: 'one two three four' }, { id: 'p2', text: 'other post' }]
const NOW = '2026-12-19T10:00:00Z'
const mark = (id, kind, start, end, extra = {}) => ({ id, post_id: 'p1', kind, start, end, quote: POSTS[0].text.slice(start, end), note: '', status: 'ok', created_at: '2026-12-01T10:00:00Z', ...extra })

const calls = { create: vi.fn(), merge: vi.fn(), openNew: vi.fn(), openMark: vi.fn(), grow: vi.fn() }

// A store that does what `useMarks` shows at once: `create` adds the mark, `merge` gives the keeper the range and hides the absorbed marks.
function Harness({ initial, kind, brush = true }) {
  const [marks, setMarks] = useState(initial)
  const store = {
    marks,
    create: (spec) => { calls.create(spec); setMarks((now) => [...now, { ...spec, id: 'new', status: 'ok', note: '', created_at: NOW }]) },
    merge: (id, range, absorb) => {
      calls.merge(id, range, absorb)
      setMarks((now) => now.filter((one) => !absorb.includes(one.id)).map((one) => (one.id === id ? { ...one, ...range } : one)))
    },
    openNew: calls.openNew,
    openMark: calls.openMark,
    grow: calls.grow
  }
  return (
    <MarksContext.Provider value={store}>
      <MarkView posts={POSTS} kind={kind} brush={brush} />
    </MarksContext.Provider>
  )
}

let frames
let spots
let container
const X0 = 1000
const Y0 = 400

beforeEach(() => {
  frames = []
  spots = new Map()
  Object.values(calls).forEach((fn) => fn.mockClear())
  vi.stubGlobal('requestAnimationFrame', (callback) => frames.push(callback))
  vi.stubGlobal('cancelAnimationFrame', (id) => { frames[id - 1] = () => {} })
  document.elementFromPoint = (x) => {
    const spot = spots.get(x)
    return spot ? document.querySelector(`[data-post="${spot.post}"] [data-start="${spot.start}"]`) : null
  }
  HTMLElement.prototype.setPointerCapture = vi.fn()
  HTMLElement.prototype.releasePointerCapture = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete document.elementFromPoint
  delete HTMLElement.prototype.setPointerCapture
  delete HTMLElement.prototype.releasePointerCapture
})

const show = (props) => { container = render(<Harness {...props} />).container }
const root = () => container.querySelector('.mark-view')
const wordAt = (post, text, from = 0) => {
  const start = POSTS.find((candidate) => candidate.id === post).text.indexOf(text, from)
  return { post, start }
}
const wordSpan = (word) => document.querySelector(`[data-post="${word.post}"] [data-start="${word.start}"]`)
const pointer = (type, target, init = {}) => {
  act(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: X0, clientY: Y0, ...init }))
  })
}
const runFrames = () => act(() => { frames.splice(0).forEach((callback) => callback()) })
// The post's markup with the mark ids left out: the preview's id is `preview` and the saved mark's is the server's.
const markup = (post) => document.querySelector(`[data-post="${post}"] .marked-text`).innerHTML.replace(/ data-mark="[^"]*"/g, '')

// A stroke from word `from` to word `to`, stopping the finger under `to` (a step of 30 px a word). Returns the markup under the finger and the lift.
function stroke(from, to) {
  pointer('pointerdown', wordSpan(from))
  const dx = to.start >= from.start ? 30 : -30
  spots.set(X0 + dx, to)
  pointer('pointermove', root(), { clientX: X0 + dx })
  runFrames()
  const during = markup(from.post)
  pointer('pointerup', root(), { clientX: X0 + dx })
  return { during, after: markup(from.post) }
}

describe('the lift changes nothing on the screen (I-B9)', () => {
  const cases = [
    ['a stroke over a mark of another colour that starts earlier', [mark('a', 'hebrew', 0, 7)], 'voice', ['two', 'three']],
    ['a stroke over a mark of another colour that starts later', [mark('a', 'hebrew', 8, 18)], 'voice', ['one', 'three']],
    ['a join with a mark of its own colour', [mark('a', 'voice', 0, 7)], 'voice', ['three', 'three']],
    ['a join that absorbs two marks', [mark('a', 'voice', 0, 3), mark('b', 'voice', 8, 13)], 'voice', ['two', 'two']],
    ['a stroke that makes a new mark', [], 'shorter', ['two', 'three']],
    ['a stroke inside a mark of its colour (nothing is written)', [mark('a', 'voice', 0, 13)], 'voice', ['two', 'two']],
    ['the same range as a mark of another colour (the new one shows, being newer)', [mark('a', 'hebrew', 4, 13)], 'voice', ['two', 'three']],
    ["Codex's case: \"one two\" in the chosen colour, \"two three\" in another, a stroke on \"three four\"", [mark('a', 'hebrew', 0, 7), mark('b', 'voice', 4, 13)], 'hebrew', ['three', 'four']]
  ]
  it.each(cases)('%s', (_name, marks, kind, [from, to]) => {
    show({ initial: marks, kind })
    const { during, after } = stroke(wordAt('p1', from), wordAt('p1', to))
    expect(after).toBe(during)
  })

  it("in Codex's case \"two three\" keeps its own colour over \"two\" and \"three\", during and after", () => {
    show({ initial: [mark('a', 'hebrew', 0, 7), mark('b', 'voice', 4, 13)], kind: 'hebrew' })
    const { during, after } = stroke(wordAt('p1', 'three'), wordAt('p1', 'four'))
    for (const html of [during, after]) {
      const holder = document.createElement('div')
      holder.innerHTML = html
      expect([...holder.querySelectorAll('mark')].map((one) => [one.className.replace('mark mark--', ''), one.textContent])).toEqual([['hebrew', 'one '], ['voice', 'two three'], ['hebrew', ' four']])
    }
    expect(calls.merge).toHaveBeenCalledWith('a', { start: 0, end: 18, quote: 'one two three four' }, [])
  })
})

describe('what the lift writes', () => {
  it('creates one mark for a stroke over unmarked words, with the post, the range, the quote and the kind', () => {
    show({ initial: [], kind: 'voice' })
    stroke(wordAt('p1', 'two'), wordAt('p1', 'three'))
    expect(calls.create).toHaveBeenCalledTimes(1)
    expect(calls.create).toHaveBeenCalledWith({ post_id: 'p1', start: 4, end: 13, quote: 'two three', kind: 'voice' })
    expect(calls.merge).not.toHaveBeenCalled()
    expect(document.querySelectorAll('mark')).toHaveLength(1)
  })

  it('marks one word for a short stroke along it', () => {
    show({ initial: [], kind: 'voice' })
    pointer('pointerdown', wordSpan(wordAt('p1', 'three')))
    pointer('pointermove', root(), { clientX: X0 + 15 })
    runFrames()
    pointer('pointerup', root(), { clientX: X0 + 15 })
    expect(calls.create).toHaveBeenCalledWith({ post_id: 'p1', start: 8, end: 13, quote: 'three', kind: 'voice' })
  })

  it('joins a mark of its own colour with merge, and writes nothing for a stroke inside one', () => {
    show({ initial: [mark('a', 'voice', 0, 7)], kind: 'voice' })
    stroke(wordAt('p1', 'three'), wordAt('p1', 'four'))
    expect(calls.merge).toHaveBeenCalledWith('a', { start: 0, end: 18, quote: 'one two three four' }, [])
    expect(calls.create).not.toHaveBeenCalled()
    calls.merge.mockClear()
    stroke(wordAt('p1', 'two'), wordAt('p1', 'three'))
    expect(calls.merge).not.toHaveBeenCalled()
    expect(calls.create).not.toHaveBeenCalled()
  })

  it('opens the note dialog for a new My note mark and saves nothing; a join of note marks opens nothing', () => {
    show({ initial: [], kind: 'note' })
    stroke(wordAt('p1', 'two'), wordAt('p1', 'three'))
    expect(calls.openNew).toHaveBeenCalledWith({ post_id: 'p1', start: 4, end: 13, quote: 'two three', kind: 'note', note: '' })
    expect(calls.create).not.toHaveBeenCalled()
    cleanup()
    calls.openNew.mockClear()
    show({ initial: [mark('a', 'note', 0, 7, { note: 'x' })], kind: 'note' })
    stroke(wordAt('p1', 'three'), wordAt('p1', 'four'))
    expect(calls.openNew).not.toHaveBeenCalled()
    expect(calls.merge).toHaveBeenCalledWith('a', { start: 0, end: 18, quote: 'one two three four' }, [])
  })

  it('writes nothing for a cancelled stroke and leaves no preview', () => {
    show({ initial: [], kind: 'voice' })
    const before = markup('p1')
    pointer('pointerdown', wordSpan(wordAt('p1', 'two')))
    spots.set(X0 + 30, wordAt('p1', 'three'))
    pointer('pointermove', root(), { clientX: X0 + 30 })
    runFrames()
    expect(document.querySelector('mark[data-mark="preview"]')).not.toBeNull()
    pointer('pointercancel', root())
    expect(document.querySelector('mark')).toBeNull()
    expect(markup('p1')).toBe(before)
    pointer('pointerup', root(), { clientX: X0 + 30 })
    expect(calls.create).not.toHaveBeenCalled()
  })

  it('stays in its post: a point on another post does not widen the stroke', () => {
    show({ initial: [], kind: 'voice' })
    pointer('pointerdown', wordSpan(wordAt('p1', 'three')))
    spots.set(X0 + 30, wordAt('p2', 'post'))
    pointer('pointermove', root(), { clientX: X0 + 30 })
    runFrames()
    pointer('pointerup', root(), { clientX: X0 + 30 })
    expect(calls.create).toHaveBeenCalledWith({ post_id: 'p1', start: 8, end: 13, quote: 'three', kind: 'voice' })
  })
})

describe('taps (I-B5)', () => {
  it('a tap still marks the word, with the flag on', () => {
    show({ initial: [], kind: 'voice' })
    pointer('pointerdown', wordSpan(wordAt('p1', 'two')))
    pointer('pointerup', wordSpan(wordAt('p1', 'two')))
    act(() => { wordSpan(wordAt('p1', 'two')).click() })
    expect(calls.create).toHaveBeenCalledWith({ post_id: 'p1', start: 4, end: 7, quote: 'two', kind: 'voice' })
    expect(HTMLElement.prototype.setPointerCapture).not.toHaveBeenCalled()
  })

  it('a tap on a mark opens it; with the brush on it also says which word was tapped (Remove word, Task 4), with it off it sends the id alone', () => {
    show({ initial: [mark('a', 'hebrew', 0, 7)], kind: 'voice' })
    act(() => { wordSpan(wordAt('p1', 'two')).click() })
    expect(calls.openMark).toHaveBeenCalledTimes(1)
    expect(calls.openMark.mock.calls[0]).toEqual(['a', { word: { start: 4, end: 7 } }])
    cleanup()
    calls.openMark.mockClear()
    show({ initial: [mark('a', 'hebrew', 0, 7)], kind: 'voice', brush: false })
    act(() => { wordSpan(wordAt('p1', 'two')).click() })
    expect(calls.openMark.mock.calls).toEqual([['a']])
  })

  it('the click after a stroke is ignored, once; the next tap works', () => {
    show({ initial: [], kind: 'voice' })
    stroke(wordAt('p1', 'two'), wordAt('p1', 'three'))
    calls.create.mockClear()
    // The capture target; a click from a pointer has `detail` 1 or more.
    act(() => { root().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })) })
    expect(calls.create).not.toHaveBeenCalled()
    expect(calls.grow).not.toHaveBeenCalled()
    pointer('pointerdown', wordSpan(wordAt('p1', 'four')))
    pointer('pointerup', wordSpan(wordAt('p1', 'four')))
    act(() => { wordSpan(wordAt('p1', 'four')).click() })
    expect(calls.grow).toHaveBeenCalledTimes(1)
  })
})

describe('the touchmove guard with a re-render that replaces the touched span', () => {
  it('still prevents the scroll on the old span, which left the document', () => {
    show({ initial: [], kind: 'voice' })
    const span = wordSpan(wordAt('p1', 'two'))
    const touch = (type, target) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      act(() => { target.dispatchEvent(event) })
      return event
    }
    touch('touchstart', span)
    pointer('pointerdown', span)
    spots.set(X0 + 30, wordAt('p1', 'two'))
    pointer('pointermove', root(), { clientX: X0 + 30 })
    runFrames()
    expect(span.isConnected, 'the span became part of a <mark>, so React replaced it').toBe(false)
    expect(touch('touchmove', span).defaultPrevented).toBe(true)
    pointer('pointerup', root(), { clientX: X0 + 30 })
    touch('touchend', span)
    expect(touch('touchmove', span).defaultPrevented).toBe(false)
  })
})

describe('the flag off (I-B6)', () => {
  it('has no brush class and no listener of the brush on the view', () => {
    const add = vi.spyOn(Element.prototype, 'addEventListener')
    show({ initial: [], kind: 'voice', brush: false })
    expect(document.querySelector('.marked-text--brush')).toBeNull()
    const own = add.mock.calls.filter((_call, index) => add.mock.contexts[index]?.classList?.contains('mark-view')).map(([name]) => name)
    expect(own).toEqual([])
    pointer('pointerdown', wordSpan(wordAt('p1', 'two')))
    spots.set(X0 + 30, wordAt('p1', 'three'))
    pointer('pointermove', root(), { clientX: X0 + 30 })
    runFrames()
    pointer('pointerup', root(), { clientX: X0 + 30 })
    expect(calls.create).not.toHaveBeenCalled()
    add.mockRestore()
  })

  it('has the brush class on every post, and listeners, with the flag on', () => {
    const add = vi.spyOn(Element.prototype, 'addEventListener')
    show({ initial: [], kind: 'voice' })
    expect([...document.querySelectorAll('.marked-text')].every((p) => p.classList.contains('marked-text--brush'))).toBe(true)
    const own = add.mock.calls.filter((_call, index) => add.mock.contexts[index]?.classList?.contains('mark-view')).map(([name]) => name)
    expect(own).toEqual(expect.arrayContaining(['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchmove']))
    add.mockRestore()
  })
})
