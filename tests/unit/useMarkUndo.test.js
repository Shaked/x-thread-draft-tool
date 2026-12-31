// Undo removes a mark that was made a moment ago. The history of cleared marks (#1170) must not read that as a request the owner dismissed.
import { expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import useMarkUndo from '../../src/utils/useMarkUndo.js'

const mark = { id: 'm1', post_id: 'p1', kind: 'shorter', note: '', start: 0, end: 3, quote: 'one', status: 'ok' }

function start() {
  const store = {
    marks: [mark],
    resolveId: (id) => id,
    create: () => 'm1',
    remove: vi.fn(async () => ({ ok: true })),
    reopen: vi.fn(async () => ({ ok: true })),
    notify: vi.fn(),
    media: { add: () => mark, clear: vi.fn() }
  }
  return { store, hook: renderHook(() => useMarkUndo(store, 'd1', true)) }
}

it('undoing a new mark clears it as cleanup; removing a mark leaves the reason to the store', async () => {
  const { store, hook } = start()
  act(() => hook.result.current.create({ kind: 'shorter', start: 0, end: 3, quote: 'one' }))
  await act(async () => hook.result.current.undo())
  expect(store.remove).toHaveBeenCalledWith('m1', { inline: true, as: 'cleanup' })
  await act(async () => hook.result.current.remove('m1'))
  expect(store.remove).toHaveBeenLastCalledWith('m1')
})

it('undoing a new media request clears it as cleanup', async () => {
  const { store, hook } = start()
  act(() => { hook.result.current.media.add({}, 'shorter') })
  await act(async () => hook.result.current.undo())
  expect(store.media.clear).toHaveBeenCalledWith(mark, 'cleanup')
})

it('undo does not clear a mark that was reopened from the history', async () => {
  const { store, hook } = start()
  act(() => hook.result.current.create({ kind: 'shorter', start: 0, end: 3, quote: 'one' }))
  expect(hook.result.current.canUndo).toBe(true)
  await act(async () => hook.result.current.reopen('m1'))
  expect(store.reopen).toHaveBeenCalledWith('m1')
  expect(hook.result.current.canUndo).toBe(false)
})
