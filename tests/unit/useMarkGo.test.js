import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { botHooksApi, marksApi } from '../../src/utils/api'
import { beginUpload, endUpload } from '../../src/utils/pendingUploads'
import { useMarkGo } from '../../src/utils/useMarkGo'

vi.mock('../../src/utils/api', () => ({
  botHooksApi: { list: vi.fn() },
  marksApi: { deliveries: vi.fn(), go: vi.fn() }
}))

const version = 7
const hook = { id: 'bot-a', is_default: true, label: 'Editor', updated_at: 't0' }
const mark = (id, note = '') => ({ id, post_id: 'p1', note, kind: 'note', quote: id, updated_at: 't0' })
const first = mark('m1')
const second = mark('m2')
const answer = (marks) => ({ changed: true, marks, version, etag: '"7.a"' })

function start() {
  const store = {
    marks: [first, second], loaded: true, flush: vi.fn(async () => true),
    waitForRequests: vi.fn(async () => true),
    waitForWrites: vi.fn(async () => new Map([[first.id, first], [second.id, second]])),
    readSnapshot: vi.fn(async () => answer([first, second])),
    resolveId: id => id,
    reload: vi.fn(), setPanel: vi.fn()
  }
  const page = renderHook(() => useMarkGo({ enabled: true, active: true, allowed: true, userId: 'u1', draftId: 'd1', getVersion: () => version, store }))
  return { ...page, store }
}

beforeEach(() => {
  sessionStorage.clear()
  botHooksApi.list.mockResolvedValue([hook])
  marksApi.deliveries.mockResolvedValue([])
  marksApi.go.mockResolvedValue({ bot_hook_id: hook.id, bot_label: hook.label, status: 'sent' })
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('Go preflight and recovery', () => {
  it('waits for writes and sends only the reviewed subset with the saved version', async () => {
    const { result, store } = start()
    await waitFor(() => expect(result.current.canSend).toBe(true))
    act(() => result.current.toggle(second.id, false))
    const pending = Promise.withResolvers()
    store.waitForRequests.mockReturnValueOnce(pending.promise)
    let send
    act(() => {
      send = result.current.send()
      result.current.send()
    })
    expect(marksApi.go).not.toHaveBeenCalled()
    await act(async () => {
      pending.resolve(true)
      await send
    })
    expect(marksApi.go).toHaveBeenCalledOnce()
    expect(marksApi.go.mock.calls[0][1]).toMatchObject({ mark_ids: [first.id], marks_etag: '"7.a"', version, bot_hook_id: hook.id, hook_updated_at: hook.updated_at })
    expect(result.current.status).toBe('Sent to Editor')
  })

  it.each(['flush', 'waitForRequests', 'waitForWrites'])('stops if %s fails', async step => {
    const { result, store } = start()
    await waitFor(() => expect(result.current.canSend).toBe(true))
    store[step].mockResolvedValueOnce(false)
    await act(async () => result.current.send())
    expect(marksApi.go).not.toHaveBeenCalled()
    expect(store.readSnapshot).not.toHaveBeenCalled()
  })

  it('waits while an image is still uploading, and says so', async () => {
    const { result } = start()
    await waitFor(() => expect(result.current.canSend).toBe(true))
    beginUpload()
    await act(async () => result.current.send())
    endUpload()
    expect(marksApi.go).not.toHaveBeenCalled()
    expect(result.current.status).toMatch(/still uploading/)
    await act(async () => result.current.send())
    expect(marksApi.go).toHaveBeenCalledOnce()
  })

  it('holds the subset when remote notes change and opens Review without sending', async () => {
    const { result, store } = start()
    await waitFor(() => expect(result.current.canSend).toBe(true))
    act(() => result.current.toggle(second.id, false))
    store.readSnapshot.mockResolvedValueOnce(answer([first, mark(second.id, 'New note'), mark('m3')]))
    await act(async () => result.current.send())
    expect(marksApi.go).not.toHaveBeenCalled()
    expect(store.setPanel).toHaveBeenCalledWith('review')
    expect(result.current.subset).toEqual([first.id])
  })

  it('stops if a saved marker instruction changes independently of the mark', async () => {
    const { result, store, rerender } = start()
    const old = { ...first, marker: { ask: 'Keep my words', updated_at: 't0' } }
    store.marks = [old, second]
    rerender()
    await waitFor(() => expect(result.current.canSend).toBe(true))
    const changed = { ...old, marker: { ask: 'Rewrite', updated_at: 't1' } }
    store.readSnapshot.mockResolvedValueOnce({ ...answer([changed, second]), etag: '"7.b"' })
    await act(async () => result.current.send())
    expect(marksApi.go).not.toHaveBeenCalled()
    expect(store.setPanel).toHaveBeenCalledWith('review')
  })

  it('distinguishes a rejected webhook from a bot change before dispatch', async () => {
    const { result } = start()
    await waitFor(() => expect(result.current.canSend).toBe(true))
    marksApi.go.mockRejectedValueOnce({ status: 409, code: 'stale_bot' })
    await act(async () => result.current.send())
    expect(result.current.status).toContain('Bot settings changed')
    marksApi.go.mockResolvedValueOnce({ bot_hook_id: hook.id, status: 'failed', http_status: 401, error_code: 'rejected' })
    await act(async () => result.current.send())
    expect(result.current.status).toContain('Check the sender key')
  })

  it('requires confirmation for the uncertain set only, including after reload', async () => {
    const delivery = { id: 'd', request_id: 'r', bot_hook_id: hook.id, status: 'unknown', mark_ids: [second.id, first.id] }
    marksApi.deliveries.mockResolvedValue([delivery])
    const { result } = start()
    await waitFor(() => expect(result.current.delivery).toEqual(delivery))
    await act(async () => result.current.send())
    expect(marksApi.go).not.toHaveBeenCalled()
    act(() => result.current.toggle(second.id, false))
    expect(result.current.delivery).toBeNull()
    act(() => result.current.useAll())
    await act(async () => result.current.send(delivery.id))
    expect(marksApi.go.mock.calls[0][1].resend_of).toBe(delivery.id)
  })

  it('retains the selected subset when reloading during a send with an uncertain result', async () => {
    const pending = Promise.withResolvers()
    marksApi.go.mockReturnValueOnce(pending.promise)
    const original = start()
    await waitFor(() => expect(original.result.current.canSend).toBe(true))
    act(() => original.result.current.toggle(second.id, false))
    act(() => { original.result.current.send() })
    await waitFor(() => expect(marksApi.go).toHaveBeenCalledOnce())
    original.unmount()
    const delivery = { id: 'd', bot_hook_id: hook.id, status: 'unknown', mark_ids: [first.id] }
    marksApi.deliveries.mockImplementation(async (_draft, id) => id ? [delivery] : [])
    const { result } = start()
    await waitFor(() => expect(result.current.status).toContain('Delivery uncertain'))
    expect(result.current.count).toBe(1)
    expect(result.current.checked(second.id)).toBe(false)
    await act(async () => result.current.send())
    expect(marksApi.go).toHaveBeenCalledOnce()
    pending.resolve(delivery)
  })

  it('recovers a lost response by the original request ID without sending again', async () => {
    const { result } = start()
    await waitFor(() => expect(result.current.canSend).toBe(true))
    marksApi.go.mockImplementationOnce(async (_draft, input) => {
      marksApi.deliveries.mockImplementation(async (_draft, requestId) => requestId === input.request_id
        ? [{ bot_hook_id: hook.id, bot_label: hook.label, status: 'sent' }]
        : [])
      throw new TypeError('Network response lost')
    })
    await act(async () => result.current.send())
    await waitFor(() => expect(result.current.status).toBe('Sent to Editor'))
    expect(marksApi.go).toHaveBeenCalledOnce()
    expect(marksApi.deliveries.mock.calls.some(([, requestId]) => requestId === marksApi.go.mock.calls[0][1].request_id)).toBe(true)
  })
})
