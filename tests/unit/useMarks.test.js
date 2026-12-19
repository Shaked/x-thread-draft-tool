// The marks store of the open draft (docs/plans/draft-marks.md 3.3 and 3.7): the load, the poll only while there are marks, the 304,
// optimistic writes with one queue per mark, the rollback on failure, and (Task 6) the server's words for a 403 or 409, a change of range
// from the dialog and a new mark cancelled while it was being saved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useMarks } from '../../src/utils/useMarks.js'
import { FAST_MS, SLOW_AFTER_MS, SLOW_MS, STOP_AFTER_MS } from '../../src/utils/useDraftLive.js'
import { marksApi } from '../../src/utils/api'

vi.mock('../../src/utils/api', () => ({
  marksApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), resolve: vi.fn() }
}))

const TEXT = 'one two three four'
const posts = [{ id: 'p1', text: TEXT }]
const serverMark = (over = {}) => ({ id: 'm1', post_id: 'p1', kind: 'hebrew', start: 0, end: 3, quote: 'one', note: '', status: 'ok', created_at: 't0', updated_at: 't0', ...over })
const answer = (marks, etag = '"1.a"') => ({ changed: true, marks, etag })

let visibility = 'visible'
const setVisible = (state) => {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}

// Lets pending promises and the effects they cause run, without moving the clock.
const settle = () => act(async () => {})
const wait = (ms) => act(async () => {
  await vi.advanceTimersByTimeAsync(ms)
})

function start({ enabled = true, marks = [] } = {}) {
  marksApi.list.mockResolvedValue(answer(marks))
  const notify = vi.fn()
  const hook = renderHook((props) => useMarks('d1', { enabled, posts, notify, ...props }), { initialProps: {} })
  return { ...hook, notify }
}

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('useMarks: load and poll', () => {
  it('the live-update rates are the ones useDraftLive exports', () => {
    expect([FAST_MS, SLOW_MS, SLOW_AFTER_MS, STOP_AFTER_MS]).toEqual([4000, 15000, 120000, 600000])
  })

  it('makes no request at all when mark features are not available', async () => {
    start({ enabled: false })
    await settle()
    await wait(60_000)
    setVisible('hidden')
    setVisible('visible')
    await settle()
    expect(marksApi.list).not.toHaveBeenCalled()
  })

  it('loads once and never polls while the draft has no marks', async () => {
    const { result } = start()
    await settle()
    expect(result.current.loaded).toBe(true)
    expect(marksApi.list).toHaveBeenCalledTimes(1)
    await wait(60_000)
    expect(marksApi.list).toHaveBeenCalledTimes(1)
  })

  it('a page that becomes visible again checks once, also with no marks (a mark made on another device)', async () => {
    const { result } = start()
    await settle()
    marksApi.list.mockResolvedValue(answer([serverMark()], '"1.b"'))
    setVisible('hidden')
    setVisible('visible')
    await settle()
    expect(marksApi.list).toHaveBeenCalledTimes(2)
    expect(result.current.marks.map((mark) => mark.id)).toEqual(['m1'])
  })

  it('polls every 4 s with the tag while there are marks; a 304 changes nothing; a mark cleared elsewhere disappears', async () => {
    const { result } = start({ marks: [serverMark()] })
    await settle()
    expect(result.current.marks).toHaveLength(1)
    expect(result.current.marks[0]).toMatchObject({ id: 'm1', status: 'ok', post_index: 1 })
    marksApi.list.mockResolvedValue({ changed: false })
    await wait(FAST_MS)
    expect(marksApi.list).toHaveBeenCalledTimes(2)
    expect(marksApi.list).toHaveBeenLastCalledWith('d1', '"1.a"')
    expect(result.current.marks).toHaveLength(1)

    marksApi.list.mockResolvedValue(answer([], '"1.c"'))
    await wait(FAST_MS)
    expect(result.current.marks).toEqual([])
    // No marks left: the poll stops.
    await wait(60_000)
    expect(marksApi.list).toHaveBeenCalledTimes(3)
  })

  it('does not poll a hidden page', async () => {
    start({ marks: [serverMark()] })
    await settle()
    setVisible('hidden')
    await wait(30_000)
    expect(marksApi.list).toHaveBeenCalledTimes(1)
  })

  it('slows to 15 s after 2 min with no change and no input, and pauses after 10 min until input', async () => {
    start({ marks: [serverMark()] })
    await settle()
    marksApi.list.mockResolvedValue({ changed: false })
    await wait(SLOW_AFTER_MS)
    const fast = marksApi.list.mock.calls.length
    await wait(SLOW_MS)
    expect(marksApi.list.mock.calls.length - fast).toBe(1)
    await wait(STOP_AFTER_MS)
    const paused = marksApi.list.mock.calls.length
    await wait(60_000)
    expect(marksApi.list.mock.calls.length).toBe(paused)
    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'))
    })
    await wait(FAST_MS)
    expect(marksApi.list.mock.calls.length).toBe(paused + 1)
  })

  it('re-anchors every mark against the text the browser holds', async () => {
    const { result, rerender } = start({ marks: [serverMark({ start: 8, end: 13, quote: 'three' })] })
    await settle()
    rerender({ posts: [{ id: 'p1', text: 'new: one two three four' }] })
    expect(result.current.marks[0]).toMatchObject({ status: 'moved', start: 13, end: 18 })
    rerender({ posts: [{ id: 'p1', text: 'nothing like it' }] })
    expect(result.current.marks[0]).toMatchObject({ status: 'stale' })
    rerender({ posts: [{ id: 'p2', text: 'three' }] })
    expect(result.current.marks[0]).toMatchObject({ status: 'gone', post_index: null })
  })
})

describe('useMarks: optimistic writes', () => {
  it('a new mark shows at once and is sent at once', async () => {
    const { result } = start()
    await settle()
    let release
    marksApi.create.mockImplementation(() => new Promise((resolve) => (release = resolve)))
    act(() => result.current.create({ post_id: 'p1', start: 4, end: 7, quote: 'two', kind: 'voice' }))
    expect(result.current.marks).toHaveLength(1)
    expect(result.current.marks[0]).toMatchObject({ kind: 'voice', start: 4, end: 7, status: 'ok' })
    // Sent with no wait (the clock does not move).
    await settle()
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start: 4, end: 7, quote: 'two', kind: 'voice' })
    await act(async () => release(serverMark({ id: 'srv', kind: 'voice', start: 4, end: 7, quote: 'two' })))
    expect(result.current.marks[0].id).toBe('srv')
  })

  it('grow taps show at once; one PATCH goes 400 ms after the last tap, after the POST has answered, with the latest range', async () => {
    const { result } = start()
    await settle()
    let release
    marksApi.create.mockImplementation(() => new Promise((resolve) => (release = resolve)))
    marksApi.update.mockImplementation(async (_draft, id, patch) => serverMark({ id, ...patch, updated_at: 't1' }))
    act(() => result.current.create({ post_id: 'p1', start: 0, end: 3, quote: 'one', kind: 'hebrew' }))
    const localId = result.current.marks[0].id
    act(() => result.current.grow(localId, { start: 0, end: 7, quote: 'one two' }))
    expect(result.current.marks[0]).toMatchObject({ start: 0, end: 7 })
    await wait(200)
    act(() => result.current.grow(localId, { start: 0, end: 13, quote: 'one two three' }))
    expect(result.current.marks[0]).toMatchObject({ start: 0, end: 13 })
    await wait(600)
    // The POST has not answered: no PATCH yet.
    expect(marksApi.update).not.toHaveBeenCalled()
    await act(async () => release(serverMark({ id: 'srv' })))
    await settle()
    expect(marksApi.update).toHaveBeenCalledTimes(1)
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'srv', { start: 0, end: 13, quote: 'one two three' })
    expect(result.current.resolveId(localId)).toBe('srv')
    expect(result.current.marks[0]).toMatchObject({ id: 'srv', start: 0, end: 13 })
  })

  it('keeps one queue per mark: growing two marks sends one PATCH each', async () => {
    const { result } = start({ marks: [serverMark(), serverMark({ id: 'm2', start: 14, end: 18, quote: 'four', kind: 'shorter' })] })
    await settle()
    marksApi.update.mockImplementation(async (_draft, id, patch) => ({ ...result.current.marks.find((mark) => mark.id === id), ...patch }))
    act(() => {
      result.current.grow('m1', { start: 0, end: 7, quote: 'one two' })
      result.current.grow('m2', { start: 8, end: 18, quote: 'three four' })
    })
    await wait(400)
    expect(marksApi.update.mock.calls.map(([, id, patch]) => [id, patch.quote]).sort()).toEqual([
      ['m1', 'one two'],
      ['m2', 'three four']
    ])
  })

  it('a failed POST takes the mark off the screen and shows the toast', async () => {
    const { result, notify } = start()
    await settle()
    marksApi.create.mockRejectedValue(Object.assign(new Error('HTTP 500'), { status: 500 }))
    marksApi.list.mockResolvedValue(answer([]))
    act(() => result.current.create({ post_id: 'p1', start: 4, end: 7, quote: 'two', kind: 'voice' }))
    expect(result.current.marks).toHaveLength(1)
    await settle()
    expect(result.current.marks).toEqual([])
    expect(notify).toHaveBeenCalledWith('Mark not saved. Check your connection.', 'danger')
  })

  it('a failed PATCH puts the mark back to what the server last said, and shows the toast', async () => {
    const { result, notify } = start({ marks: [serverMark()] })
    await settle()
    marksApi.update.mockRejectedValue(Object.assign(new Error('offline'), { status: 0 }))
    act(() => result.current.grow('m1', { start: 0, end: 7, quote: 'one two' }))
    expect(result.current.marks[0]).toMatchObject({ start: 0, end: 7 })
    await wait(400)
    await settle()
    expect(result.current.marks[0]).toMatchObject({ id: 'm1', start: 0, end: 3, quote: 'one' })
    expect(notify).toHaveBeenCalledWith('Mark not saved. Check your connection.', 'danger')
    // The server's state is read again.
    expect(marksApi.list).toHaveBeenCalledTimes(2)
  })

  it('a poll answer that crosses a write is dropped, so it cannot undo a tap', async () => {
    const { result } = start({ marks: [serverMark()] })
    await settle()
    let release
    marksApi.list.mockImplementation(() => new Promise((resolve) => (release = resolve)))
    marksApi.update.mockImplementation(async (_draft, id, patch) => serverMark({ id, ...patch }))
    await wait(FAST_MS)
    act(() => result.current.grow('m1', { start: 0, end: 7, quote: 'one two' }))
    await act(async () => release(answer([serverMark()], '"1.z"')))
    expect(result.current.marks[0]).toMatchObject({ start: 0, end: 7 })
  })

  it('the dialog writes wait for the server and answer ok or the status; a 404 drops the mark', async () => {
    const { result, notify } = start({ marks: [serverMark()] })
    await settle()
    marksApi.update.mockResolvedValueOnce(serverMark({ note: 'n', updated_at: 't2' }))
    let outcome
    await act(async () => {
      outcome = await result.current.update('m1', { note: 'n' })
    })
    expect(outcome).toEqual({ ok: true })
    expect(result.current.marks[0].note).toBe('n')

    marksApi.update.mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404 }))
    marksApi.list.mockResolvedValue(answer([]))
    await act(async () => {
      outcome = await result.current.update('m1', { note: 'again' })
    })
    expect(outcome).toEqual({ ok: false, status: 404 })
    expect(notify).toHaveBeenCalledWith('This mark was already cleared.', 'danger')
    expect(result.current.marks).toEqual([])
  })

  it('a tap before the first load answers keeps its mark', async () => {
    let answerLoad
    marksApi.list.mockImplementationOnce(() => new Promise((resolve) => (answerLoad = resolve)))
    const { result } = start()
    marksApi.create.mockResolvedValue(serverMark({ id: 'srv', kind: 'voice', start: 4, end: 7, quote: 'two' }))
    act(() => result.current.create({ post_id: 'p1', start: 4, end: 7, quote: 'two', kind: 'voice' }))
    await settle()
    await act(async () => answerLoad(answer([])))
    expect(result.current.marks.map((mark) => mark.id)).toEqual(['srv'])
  })

  it('createNow shows a mark once when a poll answered with it first', async () => {
    const { result } = start({ marks: [serverMark()] })
    await settle()
    const saved = serverMark({ id: 'n1', kind: 'note', note: 'x', start: 4, end: 7, quote: 'two' })
    let release
    marksApi.create.mockImplementation(() => new Promise((resolve) => (release = resolve)))
    let pending
    act(() => {
      pending = result.current.createNow({ post_id: 'p1', start: 4, end: 7, quote: 'two', kind: 'note', note: 'x' })
    })
    // The poll's answer already has the new mark.
    marksApi.list.mockResolvedValue(answer([serverMark(), saved], '"1.c"'))
    await act(async () => result.current.reload())
    await act(async () => {
      release(saved)
      await pending
    })
    expect(result.current.marks.map((mark) => mark.id)).toEqual(['m1', 'n1'])
  })

  it('createNow adds the mark only when the server has it; remove clears it with resolve', async () => {
    const { result, notify } = start()
    await settle()
    marksApi.create.mockResolvedValue(serverMark({ id: 'n1', kind: 'note', note: 'x' }))
    await act(async () => {
      await result.current.createNow({ post_id: 'p1', start: 0, end: 3, quote: 'one', kind: 'note', note: 'x' })
    })
    expect(result.current.marks.map((mark) => mark.id)).toEqual(['n1'])
    marksApi.resolve.mockResolvedValue({ cleared: ['n1'], not_found: [], open: 0 })
    await act(async () => {
      await result.current.remove('n1')
    })
    expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['n1'])
    expect(result.current.marks).toEqual([])
    expect(notify).toHaveBeenCalledWith('Mark removed', 'neutral')
  })

  it('a 403 or 409 with a code shows the server’s words, not "Check your connection."', async () => {
    const { result, notify } = start({ marks: [serverMark()] })
    await settle()
    marksApi.list.mockResolvedValue(answer([serverMark()]))
    marksApi.create.mockRejectedValue(Object.assign(new Error('This draft is locked. Marks work only on drafts that are not locked.'), { status: 409, code: 'locked' }))
    act(() => result.current.create({ post_id: 'p1', start: 4, end: 7, quote: 'two', kind: 'voice' }))
    await settle()
    expect(notify).toHaveBeenLastCalledWith('This draft is locked. Marks work only on drafts that are not locked.', 'danger')
    marksApi.update.mockRejectedValue(Object.assign(new Error('Marks are not turned on for this account.'), { status: 403, code: 'marks_off' }))
    await act(async () => {
      await result.current.update('m1', { note: 'n' })
    })
    expect(notify).toHaveBeenLastCalledWith('Marks are not turned on for this account.', 'danger')
    marksApi.update.mockRejectedValue(Object.assign(new Error('The post text changed. Save, then mark again.'), { status: 409, code: 'stale_text' }))
    await act(async () => {
      await result.current.update('m1', { start: 0, end: 7, quote: 'one two' })
    })
    expect(notify).toHaveBeenLastCalledWith('The post text changed. Save, then mark again.', 'danger')
    // A 409 with no code (no words from the marks routes) and a 5xx still say "Check your connection."
    marksApi.update.mockRejectedValue(Object.assign(new Error('HTTP 409'), { status: 409 }))
    await act(async () => {
      await result.current.update('m1', { note: 'n' })
    })
    expect(notify).toHaveBeenLastCalledWith('Mark not saved. Check your connection.', 'danger')
  })

  it('a change of range from the dialog shows the range the server answered', async () => {
    const { result } = start({ marks: [serverMark()] })
    await settle()
    marksApi.update.mockImplementation(async (_draft, id, patch) => serverMark({ id, ...patch, updated_at: 't3' }))
    await act(async () => {
      await result.current.update('m1', { start: 0, end: 7, quote: 'one two' })
    })
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { start: 0, end: 7, quote: 'one two' })
    expect(result.current.marks[0]).toMatchObject({ id: 'm1', start: 0, end: 7, quote: 'one two', status: 'ok' })
  })

  // Cancel came while the POST was on the way: the dialog reads as closed once the POST has gone out (before it, the save waits; Task 7).
  const afterPost = () => marksApi.create.mock.calls.length > 0

  it('createNow cancelled while its POST was on the way clears the new mark at once and does not show it', async () => {
    const { result, notify } = start()
    await settle()
    marksApi.create.mockResolvedValue(serverMark({ id: 'n9', kind: 'note', note: 'x' }))
    marksApi.resolve.mockResolvedValue({ cleared: ['n9'], not_found: [], open: 0 })
    let outcome
    await act(async () => {
      outcome = await result.current.createNow({ post_id: 'p1', start: 0, end: 3, quote: 'one', kind: 'note', note: 'x' }, { cancelled: afterPost })
    })
    expect(outcome).toEqual({ ok: false, cancelled: true })
    expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['n9'])
    expect(result.current.marks).toEqual([])
    expect(notify).not.toHaveBeenCalled()
  })

  it('a cancelled new mark that a poll showed before its resolve answered leaves the screen too', async () => {
    const { result } = start()
    await settle()
    const made = serverMark({ id: 'n8', kind: 'note', note: 'x' })
    marksApi.create.mockResolvedValue(made)
    let cleared
    marksApi.resolve.mockImplementation(() => new Promise((resolve) => (cleared = resolve)))
    let pending
    act(() => {
      pending = result.current.createNow({ post_id: 'p1', start: 0, end: 3, quote: 'one', kind: 'note', note: 'x' }, { cancelled: afterPost })
    })
    await settle()
    // A poll between the POST and the resolve has the new mark.
    marksApi.list.mockResolvedValue(answer([made], '"1.p"'))
    await act(async () => result.current.reload())
    expect(result.current.marks.map((mark) => mark.id)).toEqual(['n8'])
    await act(async () => {
      cleared({ cleared: ['n8'], not_found: [], open: 0 })
      await pending
    })
    expect(result.current.marks).toEqual([])
  })

  it('createNow waits for the editor’s flush before its POST (Task 7)', async () => {
    let release
    const flush = vi.fn(() => new Promise((resolve) => (release = resolve)))
    const { result, rerender } = start()
    await settle()
    rerender({ flush })
    marksApi.create.mockResolvedValue(serverMark({ id: 'n2', kind: 'note', note: 'x' }))
    let pending
    act(() => {
      pending = result.current.createNow({ post_id: 'p1', start: 0, end: 3, quote: 'one', kind: 'note', note: 'x' })
    })
    await settle()
    expect(flush).toHaveBeenCalledTimes(1)
    expect(marksApi.create).not.toHaveBeenCalled()
    await act(async () => {
      release(true)
      await pending
    })
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start: 0, end: 3, quote: 'one', kind: 'note', note: 'x' })
    expect(result.current.marks.map((mark) => mark.id)).toEqual(['n2'])
  })

  it('createNow cancelled while the editor’s flush is pending sends no POST and clears nothing (3.4: Cancel saves nothing)', async () => {
    let release
    const flush = vi.fn(() => new Promise((resolve) => (release = resolve)))
    let closed = false
    const { result, rerender, notify } = start()
    await settle()
    rerender({ flush })
    let pending
    act(() => {
      pending = result.current.createNow({ post_id: 'p1', start: 0, end: 3, quote: 'one', kind: 'note', note: 'x' }, { cancelled: () => closed })
    })
    await settle()
    expect(flush).toHaveBeenCalledTimes(1)
    closed = true
    let outcome
    await act(async () => {
      release(true)
      outcome = await pending
    })
    expect(outcome).toEqual({ ok: false, cancelled: true })
    expect(marksApi.create).not.toHaveBeenCalled()
    expect(marksApi.resolve).not.toHaveBeenCalled()
    expect(result.current.marks).toEqual([])
    expect(notify).not.toHaveBeenCalled()
  })

  it('a 409 stale_text on createNow says "The post changed. Select the text again." (3.4), not the server’s words', async () => {
    const { result, notify } = start()
    await settle()
    marksApi.create.mockRejectedValue(Object.assign(new Error('The post text changed. Save, then mark again.'), { status: 409, code: 'stale_text' }))
    let outcome
    await act(async () => {
      outcome = await result.current.createNow({ post_id: 'p1', start: 0, end: 3, quote: 'one', kind: 'note', note: 'x' })
    })
    expect(outcome).toEqual({ ok: false, status: 409 })
    expect(notify).toHaveBeenCalledWith('The post changed. Select the text again.', 'danger')
    expect(result.current.marks).toEqual([])
  })

  it('the limit of 100 marks shows the server’s words', async () => {
    const { result, notify } = start()
    await settle()
    marksApi.create.mockRejectedValue(Object.assign(new Error('This draft has 100 marks. Clear some first.'), { status: 409, code: 'too_many' }))
    act(() => result.current.create({ post_id: 'p1', start: 4, end: 7, quote: 'two', kind: 'voice' }))
    await settle()
    expect(notify).toHaveBeenCalledWith('This draft has 100 marks. Clear some first.', 'danger')
    expect(result.current.marks).toEqual([])
  })
})
