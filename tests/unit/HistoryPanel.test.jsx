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

describe('compare requests', () => {
  it('ignores an older answer that arrives after a newer one', async () => {
    const row = { seq: 2, actor_name: 'Editor', actor_kind: 'user', created_at: new Date().toISOString(), label: null, summary: 'changed post 1' }
    draftsApi.revisions.mockResolvedValue({ revisions: [row], next_before: null })
    const answer = (text) => ({ revision: row, state: { posts: [{ text }] }, diff: { title: null, added: [], removed: [], moved: [], rewritten: [], edited: [] } })
    let older
    draftsApi.revision.mockImplementationOnce(() => new Promise((resolve) => (older = resolve))).mockResolvedValueOnce(answer('newest'))
    renderPanel()
    await userEvent.click(await screen.findByText('Open'))
    await userEvent.click(screen.getByLabelText('Preview'))
    expect(await screen.findByText('newest')).toBeTruthy()
    older(answer('stale'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText('stale')).toBeNull()
    expect(screen.getByText('newest')).toBeTruthy()
  })
})

describe('restore in flight', () => {
  it('cannot be closed until the restore answers', async () => {
    const row = { seq: 2, actor_name: 'Editor', actor_kind: 'user', created_at: new Date().toISOString(), label: null, summary: 'changed post 1' }
    draftsApi.revisions.mockResolvedValue({ revisions: [row], next_before: null })
    draftsApi.revision.mockResolvedValue({ revision: row, state: { posts: [] }, diff: { title: null, added: [], removed: [], moved: [], rewritten: [], edited: [] } })
    let finish
    const onRestore = vi.fn(() => new Promise((resolve) => (finish = resolve)))
    renderPanel({ onRestore })
    await userEvent.click(await screen.findByText('Open'))
    await userEvent.click(await screen.findByText('Restore this version'))
    await userEvent.click(screen.getAllByText('Restore this version').at(-1))
    await waitFor(() => expect(onRestore).toHaveBeenCalled())
    expect(screen.getByText('Close').closest('button').getAttribute('aria-disabled') ?? String(screen.getByText('Close').closest('button').disabled)).toBe('true')
    expect(screen.getByText('← All revisions').closest('button').disabled).toBe(true)
    finish('restored')
    await waitFor(() => expect(screen.getByText('Close').closest('button').getAttribute('aria-disabled')).not.toBe('true'))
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
