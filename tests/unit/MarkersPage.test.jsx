import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import MarkerPanel, { QuickMarker } from '../../src/components/MarkerPanel.jsx'
import MarkersPage from '../../src/pages/MarkersPage.jsx'
import { markersApi } from '../../src/utils/api'
import { setMarkers, useKinds } from '../../src/utils/customKinds'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'

vi.mock('../../src/utils/api', () => ({
  markersApi: { list: vi.fn(), add: vi.fn(), change: vi.fn(), remove: vi.fn(), suggest: vi.fn() },
  authApi: { logout: vi.fn() }
}))

const SOURCE = { id: 'custom:11111111-1111-4111-8111-111111111111', label: 'Needs a source', ask: 'Link the study.', targets: ['text', 'post'], from: null, removed: false }
let stored

function renderPage(userId) {
  return render(
    <MemoryRouter>
      <ConfirmProvider>
        <MarkersPage userId={userId} />
      </ConfirmProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  stored = []
  markersApi.list.mockImplementation(async () => ({ markers: stored, candidates: [], limit: 20 }))
  markersApi.add.mockImplementation(async (marker) => {
    const made = { id: `custom:2222222${stored.length}-2222-4222-8222-222222222222`, from: null, removed: false, targets: ['text'], ...marker }
    stored = [...stored, made]
    return made
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  setMarkers([])
})

describe('MarkersPage', () => {
  it('keeps a saving panel open on Escape and drops a late response after an account switch', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn()
    const onCancel = vi.fn()
    const pending = Promise.withResolvers()
    markersApi.add.mockReturnValueOnce(pending.promise)
    const view = render(
      <MarkerPanel ariaLabel="New marker" onClose={onCancel}>
        <QuickMarker note={SOURCE.ask} onApply={onApply} onCancel={onCancel} />
      </MarkerPanel>
    )
    await user.type(screen.getByRole('textbox', { name: 'Name' }), SOURCE.label)
    await user.click(screen.getByRole('button', { name: 'Add marker' }))
    expect(markersApi.add).toHaveBeenCalledOnce()
    screen.getByRole('complementary').focus()
    await user.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
    view.unmount()
    const other = { ...SOURCE, id: 'custom:33333333-3333-4333-8333-333333333333', label: 'Unrelated marker' }
    setMarkers([other])
    const { result } = renderHook(() => useKinds())
    await act(async () => pending.resolve(SOURCE))
    expect(onApply).not.toHaveBeenCalled()
    expect(result.current.kindsFor('text').filter(one => one.custom).map(one => one.label)).toEqual([other.label])
  })

  it('adds a marker with its name, ask and targets, and the editor gets it', async () => {
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText('Save a note as a marker while you work, or add one here.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New marker' }))
    const add = screen.getByRole('button', { name: 'Add marker' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Needs a source')
    await user.type(screen.getByRole('textbox', { name: 'What the AI should do' }), 'Link the study.')
    await user.click(screen.getByRole('checkbox', { name: 'Whole posts' }))
    await user.click(add)
    await waitFor(() => expect(markersApi.add).toHaveBeenCalledWith({ label: 'Needs a source', ask: 'Link the study.', targets: ['text', 'post'], color: '#0891b2', request_id: expect.any(String) }))
    const row = (await screen.findByText('Needs a source')).closest('li')
    expect(within(row).getByText('Words, Whole posts')).toBeInTheDocument()
    const { result } = renderHook(() => useKinds())
    expect(result.current.kindsFor('text').at(-1)).toMatchObject({ label: 'Needs a source', en: 'Link the study.', custom: true })
    expect(result.current.kindOf('custom:99999999-9999-4999-8999-999999999999').label).toBe('Removed marker')
  })

  it('changes and removes a marker', async () => {
    stored = [SOURCE]
    markersApi.change.mockImplementation(async (id, patch) => {
      stored = [{ ...SOURCE, ...patch }]
      return stored[0]
    })
    markersApi.remove.mockImplementation(async () => {
      stored = []
      return { removed: SOURCE.id }
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Edit Needs a source' }))
    expect(screen.getByRole('form', { name: 'Edit marker' })).toBeInTheDocument()
    const name = screen.getByRole('textbox', { name: 'Name' })
    await user.clear(name)
    await user.type(name, 'Source please')
    await user.click(screen.getByRole('button', { name: 'Save marker' }))
    await waitFor(() => expect(markersApi.change).toHaveBeenCalledWith(SOURCE.id, { label: 'Source please', ask: 'Link the study.', targets: ['text', 'post'], color: '#904eea' }))
    await user.click(await screen.findByRole('button', { name: 'Remove Source please' }))
    await user.click(screen.getByRole('button', { name: 'Remove marker' }))
    await waitFor(() => expect(markersApi.remove).toHaveBeenCalledWith(SOURCE.id))
    expect(await screen.findByText('Save a note as a marker while you work, or add one here.')).toBeInTheDocument()
  })

  it('scans past marks, shows what Jev found, and adds a suggestion', async () => {
    const usage = [{ kind: 'note', label: 'My note', count: 5 }, { kind: 'shorter', label: 'Make it shorter', count: 2 }]
    markersApi.list.mockResolvedValue({ markers: [], kinds_used: usage, limit: 20 })
    markersApi.suggest.mockResolvedValue({
      total: 5,
      marks: 7,
      scanned: 5,
      unmatched: 2,
      kinds_used: [{ kind: 'note', label: 'My note', count: 5 }, { kind: 'shorter', label: 'Make it shorter', count: 2 }],
      suggestions: [{ key: 'source', label: 'Add a source', ask: 'Add a source for this.', targets: ['text'], matches: 3, examples: ['where is this from?', 'לינק למחקר'] }]
    })
    const user = userEvent.setup()
    renderPage()
    const graph = await screen.findByRole('region', { name: 'Marker usage' })
    expect(within(graph).getAllByRole('meter').map(one => one.value)).toEqual([5, 2])
    expect(markersApi.suggest).not.toHaveBeenCalled()
    await user.click(await screen.findByRole('button', { name: 'Scan my marks' }))
    expect(await screen.findByText('Read 5 notes of 7 marks.')).toBeInTheDocument()
    const row = screen.getByRole('region', { name: 'New markers' })
    expect(within(row).getByRole('meter', { name: 'Add a source' })).toHaveAttribute('value', '3')
    await user.click(within(row).getByText('Original notes'))
    expect(within(row).getByText('לינק למחקר')).toHaveAttribute('dir', 'auto')
    await user.click(within(row).getByRole('button', { name: 'Add Add a source' }))
    await waitFor(() => expect(markersApi.add).toHaveBeenCalledWith({ label: 'Add a source', ask: 'Add a source for this.', targets: ['text'], from: 'source', color: '#0891b2', request_id: expect.any(String) }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add Add a source' })).toBeNull())
    expect(screen.getByText('All suggestions added.')).toBeInTheDocument()
  })

  it('resumes only the last completed batch after a failed scan and a reload', async () => {
    const user = userEvent.setup()
    const progress = { marks: 26, scanned: 12, total: 23, partial: true, cursor: 'batch-one', suggestions: [] }
    const final = { ...progress, partial: false, cursor: null, scanned: 23 }
    markersApi.suggest.mockResolvedValueOnce(progress).mockRejectedValueOnce(new Error('Try again later.')).mockResolvedValueOnce(final)
    renderPage('alice')
    await user.click(await screen.findByRole('button', { name: 'Scan my marks' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again later.')
    expect(screen.getByText('Partial results · 12 of 23 notes checked')).toBeInTheDocument()
    cleanup()
    renderPage('bob')
    expect(await screen.findByRole('button', { name: 'Scan my marks' })).toBeInTheDocument()
    expect(markersApi.suggest).toHaveBeenCalledTimes(2)
    cleanup()
    renderPage('alice')
    await user.click(await screen.findByRole('button', { name: 'Resume scan' }))
    expect(await screen.findByText('Read 23 notes of 26 marks.')).toBeInTheDocument()
    expect(markersApi.suggest.mock.calls).toEqual([[null], ['batch-one'], ['batch-one']])
    expect(screen.queryByText(/Partial results/)).toBeNull()
    expect(screen.getByText(/No new patterns/)).toBeInTheDocument()
  })

  it('shows the reason when the scan is refused', async () => {
    markersApi.suggest.mockRejectedValue(Object.assign(new Error('The judge is not set up on this server. An AI app can answer the questions.'), { code: 'judge_off' }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Scan my marks' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The judge is not set up on this server.')
  })
})
