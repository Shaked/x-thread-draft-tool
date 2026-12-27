// The Markers page (#1148, docs/plans/mark-kinds.md section 4): add, change and remove markers, and Suggest markers. Written by role and
// text. The page also sets the list the editor's swatches use (src/utils/customKinds.js).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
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

function renderPage() {
  return render(
    <MemoryRouter>
      <ConfirmProvider>
        <MarkersPage />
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
  it('adds a marker with its name, ask and targets, and the editor gets it', async () => {
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText('No markers yet. Add one above, or let Jev suggest some.')).toBeInTheDocument()
    const add = screen.getByRole('button', { name: 'Add marker' })
    expect(add).toHaveAttribute('aria-disabled', 'true')
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Needs a source')
    await user.type(screen.getByRole('textbox', { name: 'What the AI should do' }), 'Link the study.')
    await user.click(screen.getByRole('checkbox', { name: 'Whole posts' }))
    await user.click(add)
    await waitFor(() => expect(markersApi.add).toHaveBeenCalledWith({ label: 'Needs a source', ask: 'Link the study.', targets: ['text', 'post'] }))
    const row = (await screen.findByText('Needs a source')).closest('li')
    expect(within(row).getByText('Marks: Words, Whole posts')).toBeInTheDocument()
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
    expect(screen.getByRole('heading', { name: 'Change marker' })).toBeInTheDocument()
    const name = screen.getByRole('textbox', { name: 'Name' })
    await user.clear(name)
    await user.type(name, 'Source please')
    await user.click(screen.getByRole('button', { name: 'Save marker' }))
    await waitFor(() => expect(markersApi.change).toHaveBeenCalledWith(SOURCE.id, { label: 'Source please', ask: 'Link the study.', targets: ['text', 'post'] }))
    await user.click(await screen.findByRole('button', { name: 'Remove Source please' }))
    await user.click(screen.getByRole('button', { name: 'Remove marker' }))
    await waitFor(() => expect(markersApi.remove).toHaveBeenCalledWith(SOURCE.id))
    expect(await screen.findByText('No markers yet. Add one above, or let Jev suggest some.')).toBeInTheDocument()
  })

  it('scans past marks, shows what Jev found, and adds a suggestion', async () => {
    markersApi.suggest.mockResolvedValue({
      marks: 7,
      scanned: 5,
      unmatched: 2,
      kinds_used: [{ kind: 'note', label: 'My note', count: 5 }, { kind: 'shorter', label: 'Make it shorter', count: 2 }],
      suggestions: [{ key: 'source', label: 'Add a source', ask: 'Add a source for this.', targets: ['text'], matches: 3, examples: ['where is this from?', 'לינק למחקר'] }]
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Scan my marks' }))
    expect(await screen.findByText('Read 5 notes of 7 marks. 2 asked for none of these.')).toBeInTheDocument()
    expect(screen.getByText('Marks you used most: My note (5), Make it shorter (2).')).toBeInTheDocument()
    const row = screen.getByText('Add a source').closest('li')
    expect(within(row).getByText('3 notes ask for this')).toBeInTheDocument()
    expect(within(row).getByText('לינק למחקר')).toHaveAttribute('dir', 'auto')
    await user.click(within(row).getByRole('button', { name: 'Add Add a source' }))
    await waitFor(() => expect(markersApi.add).toHaveBeenCalledWith({ label: 'Add a source', ask: 'Add a source for this.', targets: ['text'], from: 'source' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add Add a source' })).toBeNull())
    expect(screen.getByText('No marker to suggest yet. Two notes have to ask for the same thing.')).toBeInTheDocument()
  })

  it('shows the reason when the scan is refused', async () => {
    markersApi.suggest.mockRejectedValue(Object.assign(new Error('The judge is not set up on this server. An AI app can answer the questions.'), { code: 'judge_off' }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Scan my marks' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The judge is not set up on this server.')
  })
})
