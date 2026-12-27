import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { KIND_KEY, MODE_KEY, marksAvailable, useMarkMode } from '../../src/utils/useMarkMode.js'
import { markersApi } from '../../src/utils/api.js'
import { setMarkers } from '../../src/utils/customKinds.js'

const on = { id: 'u1', flags: { marks: 'on' } }
const draft = { id: 'd1', posts: [{ id: 'p1', text: 'hi' }] }

function start(props = {}) {
  const flush = vi.fn(async () => true)
  const onFail = vi.fn()
  const hook = renderHook((current) => useMarkMode({ user: on, draft, published: false, conflict: null, flush, onFail, ...current }), { initialProps: props })
  return { ...hook, flush, onFail }
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('marksAvailable (docs/plans/draft-marks.md 3.1)', () => {
  it('needs the flag on, an open draft that is not locked and not published', () => {
    expect(marksAvailable({ user: on, draft, published: false })).toBe(true)
    expect(marksAvailable({ user: { id: 'u1', flags: { marks: 'off' } }, draft, published: false })).toBe(false)
    expect(marksAvailable({ user: { id: 'u1', flags: {} }, draft, published: false })).toBe(false)
    expect(marksAvailable({ user: on, draft: null, published: false })).toBe(false)
    expect(marksAvailable({ user: on, draft, published: true })).toBe(false)
  })

  it('is off for any copy kept in this browser (it may hold unsaved edits), with a session or without', () => {
    expect(marksAvailable({ user: on, draft, published: false, fromCache: true })).toBe(false)
    expect(marksAvailable({ user: on, draft, published: false, fromCache: false })).toBe(true)
  })

  it('is off for a locked draft and for no session (a cached copy opened signed out)', () => {
    expect(marksAvailable({ user: on, draft: { ...draft, locked: true }, published: false })).toBe(false)
    expect(marksAvailable({ user: null, draft, published: false })).toBe(false)
  })
})

describe('useMarkMode', () => {
  it('starts in edit mode and enters mark mode after the pending save, remembering the mode', async () => {
    const { result, flush } = start()
    expect(result.current.markMode).toBe(false)
    await act(() => result.current.enter())
    expect(flush).toHaveBeenCalledTimes(1)
    expect(result.current.markMode).toBe(true)
    expect(localStorage.getItem(MODE_KEY)).toBe('mark')
    act(() => result.current.leave())
    expect(result.current.markMode).toBe(false)
    expect(localStorage.getItem(MODE_KEY)).toBe('edit')
  })

  it('is loading while the save runs', async () => {
    let finish
    const flush = vi.fn(() => new Promise((resolve) => { finish = resolve }))
    const { result } = start({ flush })
    let entering
    act(() => { entering = result.current.enter() })
    expect(result.current.entering).toBe(true)
    await act(async () => { finish(true); await entering })
    expect(result.current.entering).toBe(false)
    expect(result.current.markMode).toBe(true)
  })

  it('stays in edit mode and says so when the save fails or a conflict is open', async () => {
    for (const answer of [false, 'conflict']) {
      const { result, onFail } = start({ flush: vi.fn(async () => answer) })
      await act(() => result.current.enter())
      expect(result.current.markMode, String(answer)).toBe(false)
      expect(onFail).toHaveBeenCalledTimes(1)
      expect(localStorage.getItem(MODE_KEY)).toBeNull()
      cleanup()
    }
    const { result, onFail } = start({ flush: vi.fn(async () => { throw new Error('offline') }) })
    await act(() => result.current.enter())
    expect(result.current.markMode).toBe(false)
    expect(onFail).toHaveBeenCalledTimes(1)
  })

  it('opens in the mode used last, but not while mark features are not available', () => {
    localStorage.setItem(MODE_KEY, 'mark')
    expect(start().result.current.markMode).toBe(true)
    cleanup()
    expect(start({ user: { id: 'u1', flags: { marks: 'off' } } }).result.current.markMode).toBe(false)
    cleanup()
    expect(start({ published: true }).result.current.markMode).toBe(false)
    cleanup()
    expect(start({ draft: null }).result.current.markMode).toBe(false)
  })

  it('opens a cached copy in edit mode even when mark was the last mode, and does not enter from it', async () => {
    localStorage.setItem(MODE_KEY, 'mark')
    const { result, flush } = start({ fromCache: true })
    expect(result.current.available).toBe(false)
    expect(result.current.markMode).toBe(false)
    await act(() => result.current.enter())
    expect(flush).not.toHaveBeenCalled()
  })

  it('goes back to edit mode when features stop being available, and when a conflict opens', () => {
    localStorage.setItem(MODE_KEY, 'mark')
    const { result, rerender } = start()
    expect(result.current.markMode).toBe(true)
    rerender({ published: true })
    expect(result.current.markMode).toBe(false)
    rerender({ published: false })
    expect(result.current.markMode).toBe(true)
    rerender({ conflict: { version: 2 } })
    expect(result.current.markMode).toBe(false)
    rerender({ conflict: null })
    expect(result.current.markMode, 'a conflict that is over does not bring mark mode back by itself').toBe(false)
  })

  it('does not enter while it cannot be used, and does not start a second save', async () => {
    const off = start({ user: { id: 'u1', flags: { marks: 'off' } } })
    await act(() => off.result.current.enter())
    expect(off.flush).not.toHaveBeenCalled()
    cleanup()
    const inConflict = start({ conflict: { version: 2 } })
    await act(() => inConflict.result.current.enter())
    expect(inConflict.flush).not.toHaveBeenCalled()
  })

  it('answers `brush` only with the flag mark_brush on and mark features available (brush plan 3.1)', () => {
    const flags = (marks, mark_brush) => ({ id: 'u1', flags: { marks, mark_brush } })
    expect(start().result.current.brush, 'the flag is not in the answer').toBe(false)
    cleanup()
    expect(start({ user: flags('on', 'off') }).result.current.brush).toBe(false)
    cleanup()
    expect(start({ user: flags('on', 'on') }).result.current.brush).toBe(true)
    cleanup()
    expect(start({ user: flags('off', 'on') }).result.current.brush, 'marks off').toBe(false)
    cleanup()
    expect(start({ user: flags('on', 'on'), published: true }).result.current.brush, 'not available').toBe(false)
    cleanup()
    expect(start({ user: flags('on', 'on'), fromCache: true }).result.current.brush, 'a cached copy').toBe(false)
    cleanup()
    expect(start({ user: flags('on', 'on'), draft: { ...draft, locked: true } }).result.current.brush, 'locked').toBe(false)
    cleanup()
    expect(start({ user: null }).result.current.brush).toBe(false)
  })

  it('starts with the Hebrew colour, remembers the last colour on the device and ignores an unknown one', () => {
    const first = start()
    expect(first.result.current.kind).toBe('hebrew')
    act(() => first.result.current.setKind('voice'))
    expect(first.result.current.kind).toBe('voice')
    expect(localStorage.getItem(KIND_KEY)).toBe('voice')
    act(() => first.result.current.setKind('nope'))
    expect(first.result.current.kind).toBe('voice')
    cleanup()
    expect(start().result.current.kind).toBe('voice')
    cleanup()
    localStorage.setItem(KIND_KEY, 'bogus')
    expect(start().result.current.kind).toBe('hebrew')
  })

  it('loads the markers with the flag mark_kinds on, takes one on words as the colour, and falls back when it is gone (#1148)', async () => {
    const SOURCE = { id: 'custom:11111111-1111-4111-8111-111111111111', label: 'Source', ask: 'Link it.', targets: ['text'] }
    const ON_POSTS = { id: 'custom:22222222-2222-4222-8222-222222222222', label: 'Whole', ask: 'x', targets: ['post'] }
    const list = vi.spyOn(markersApi, 'list').mockResolvedValue({ markers: [SOURCE, ON_POSTS] })
    start()
    expect(list).not.toHaveBeenCalled()
    cleanup()
    const { result } = start({ user: { id: 'u1', flags: { marks: 'on', mark_kinds: 'on' } } })
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      act(() => result.current.setKind(SOURCE.id))
      expect(result.current.kind).toBe(SOURCE.id)
    })
    act(() => result.current.setKind(ON_POSTS.id))
    expect(result.current.kind).toBe(SOURCE.id)
    act(() => setMarkers([]))
    expect(result.current.kind).toBe('hebrew')
    list.mockRestore()
  })

  it('drops the loaded markers when mark_kinds turns off without a reload, so none is offered (#1148)', async () => {
    const SOURCE = { id: 'custom:11111111-1111-4111-8111-111111111111', label: 'Source', ask: 'Link it.', targets: ['text'] }
    const list = vi.spyOn(markersApi, 'list').mockResolvedValue({ markers: [SOURCE] })
    const { result, rerender } = start({ user: { id: 'u1', flags: { marks: 'on', mark_kinds: 'on' } } })
    await waitFor(() => {
      act(() => result.current.setKind(SOURCE.id))
      expect(result.current.kind).toBe(SOURCE.id)
    })
    rerender({ user: { id: 'u1', flags: { marks: 'on', mark_kinds: 'off' } } })
    expect(result.current.kind).toBe('hebrew')
    act(() => result.current.setKind(SOURCE.id))
    expect(result.current.kind).toBe('hebrew')
    list.mockRestore()
  })

  it('works when storage is blocked', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    const { result } = start()
    await act(() => result.current.enter())
    expect(result.current.markMode).toBe(true)
    act(() => result.current.setKind('note'))
    expect(result.current.kind).toBe('note')
    blocked.mockRestore()
    write.mockRestore()
  })
})
