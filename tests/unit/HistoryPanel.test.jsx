import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import HistoryPanel, { agoText, changeRows } from '../../src/components/HistoryPanel.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'
import { draftsApi } from '../../src/utils/api.js'

vi.mock('../../src/utils/api.js', () => ({
  draftsApi: { revisions: vi.fn(), revision: vi.fn(), restoreRevision: vi.fn() }
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const renderPanel = (props = {}) =>
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <div id="root" />
        <HistoryPanel open onClose={() => {}} draftId="d1" onRestore={vi.fn()} {...props} />
      </ConfirmProvider>
    </MemoryRouter>
  )

describe('HistoryPanel', () => {
  it('says there is no history yet', async () => {
    draftsApi.revisions.mockResolvedValue({ revisions: [], next_before: null })
    renderPanel()
    expect(await screen.findByText('No history yet')).toBeTruthy()
    expect(screen.queryByText('Load more')).toBeNull()
  })

  it('shows a failed list as an alert and tries again', async () => {
    draftsApi.revisions.mockRejectedValueOnce(new Error('Server down')).mockResolvedValueOnce({ revisions: [], next_before: null })
    renderPanel()
    expect((await screen.findByRole('alert')).textContent).toContain('Server down')
    await userEvent.click(screen.getByText('Try again'))
    expect(await screen.findByText('No history yet')).toBeTruthy()
  })

  it('lists a row as who, when and what, and loads more', async () => {
    const row = (seq) => ({ seq, actor_name: 'ChatGPT', actor_kind: 'app', created_at: new Date(Date.now() - 180000).toISOString(), label: null, summary: 'changed post 2, added post 5' })
    draftsApi.revisions.mockResolvedValueOnce({ revisions: [row(3)], next_before: 3 }).mockResolvedValueOnce({ revisions: [row(2)], next_before: null })
    renderPanel()
    expect(await screen.findByText('ChatGPT · 3 min ago · changed post 2, added post 5')).toBeTruthy()
    await userEvent.click(screen.getByText('Load more'))
    await waitFor(() => expect(screen.getAllByText(/ChatGPT/).length).toBe(2))
    expect(screen.queryByText('Load more')).toBeNull()
  })
})

describe('helpers', () => {
  it('writes the age in plain words', () => {
    const now = Date.parse('2026-12-02T12:00:00Z')
    expect(agoText('2026-12-02T11:59:30Z', now)).toBe('just now')
    expect(agoText('2026-12-02T11:57:00Z', now)).toBe('3 min ago')
    expect(agoText('2026-12-02T09:00:00Z', now)).toBe('3 h ago')
  })

  it('puts the moved badge on an edited post and orders rows by place', () => {
    const diff = {
      title: null,
      added: [{ id: 'c', n: 0, index: 2, post: { text: 'new' } }],
      removed: [],
      edited: [{ id: 'a', n: 0, index: 0, words: [{ op: 'same', text: 'x' }], post: { text: 'x' } }],
      moved: [{ id: 'a', n: 0, from: 5, to: 0 }],
      rewritten: []
    }
    const rows = changeRows(diff, { posts: [] })
    expect(rows.map((r) => r.kind)).toEqual(['edited', 'added'])
    expect(rows[0].moved).toBe(6)
  })
})
