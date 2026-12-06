import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import ViewAsBar from '../../src/components/ViewAsBar.jsx'
import AppMenu from '../../src/components/AppMenu.jsx'
import DraftList from '../../src/components/DraftList.jsx'
import ShareLinkButton from '../../src/components/ShareLinkButton.jsx'
import ExportOptions from '../../src/components/ExportOptions.jsx'
import TokensPage from '../../src/pages/TokensPage.jsx'
import { adminApi, draftsApi, tokensApi } from '../../src/utils/api'
import { clearCachedDrafts } from '../../src/utils/draftCache'
import { CurrentUserContext } from '../../src/utils/currentUser'
import { ViewAsContext } from '../../src/utils/viewAs'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'

vi.mock('../../src/utils/api', () => ({
  adminApi: { endViewAs: vi.fn() },
  draftsApi: { list: vi.fn(), create: vi.fn(), remove: vi.fn(), createShareToken: vi.fn() },
  tokensApi: { list: vi.fn(), create: vi.fn(), revoke: vi.fn() },
  authApi: { logout: vi.fn() }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn() }))

const VIEW_AS = { login: 'alice', user_id: 'u-1', expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString() }
const ADMIN = { id: 'admin-1', login: 'root', role: 'admin', view_as: VIEW_AS }

function wrap(ui, viewAs = VIEW_AS) {
  return render(
    <CurrentUserContext.Provider value={ADMIN}>
      <ViewAsContext.Provider value={viewAs}>
        <ToastProvider>
          <MemoryRouter>
            <ConfirmProvider>{ui}</ConfirmProvider>
          </MemoryRouter>
        </ToastProvider>
      </ViewAsContext.Provider>
    </CurrentUserContext.Provider>
  )
}

describe('ViewAsBar', () => {
  let assign
  beforeEach(() => {
    assign = vi.fn()
    Object.defineProperty(window, 'location', { value: { ...window.location, assign }, configurable: true, writable: true })
    adminApi.endViewAs.mockResolvedValue({ ok: true })
  })
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
    vi.clearAllMocks()
  })

  it('shows only when view_as is set', () => {
    const { unmount } = wrap(<ViewAsBar />, null)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    unmount()
    wrap(<ViewAsBar />)
    expect(screen.getByRole('status')).toHaveTextContent(/Viewing as alice · read-only · ends \d\d:\d\d UTC/)
  })

  it('Cancel calls the API, then does a full page load of the user page', async () => {
    wrap(<ViewAsBar />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(adminApi.endViewAs).toHaveBeenCalledTimes(1)
    expect(assign).toHaveBeenCalledWith('/admin/users/u-1')
    expect(clearCachedDrafts).not.toHaveBeenCalled()
  })

  it('stays on the page and says why when ending fails, then works on a second try', async () => {
    adminApi.endViewAs.mockRejectedValueOnce(new Error('Admin limit reached'))
    wrap(<ViewAsBar />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Admin limit reached')
    expect(assign).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(assign).toHaveBeenCalledWith('/admin/users/u-1')
  })

  it('at expires_at a timer does the same full page load', async () => {
    vi.useFakeTimers()
    wrap(<ViewAsBar />)
    expect(assign).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30 * 60 * 1000 + 10)
    })
    expect(assign).toHaveBeenCalledWith('/admin/users/u-1')
    expect(clearCachedDrafts).not.toHaveBeenCalled()
  })

  it('never fires sooner than 15 seconds, even for a past end time (a device clock ahead of the server)', async () => {
    vi.useFakeTimers()
    wrap(<ViewAsBar />, { ...VIEW_AS, expires_at: new Date(Date.now() - 60 * 1000).toISOString() })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(assign).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11000)
    })
    expect(assign).toHaveBeenCalledWith('/admin/users/u-1')
  })

  it('shows a bar and does not crash for an end time that is not a date', () => {
    wrap(<ViewAsBar />, { ...VIEW_AS, expires_at: 'soon-ish' })
    expect(screen.getByRole('status')).toHaveTextContent('Viewing as alice')
  })
})

describe('ViewAsBar with a far-away end time', () => {
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('does not reload at once (a timer delay over 2^31 ms would fire immediately)', async () => {
    const assign = vi.fn()
    Object.defineProperty(window, 'location', { value: { ...window.location, assign }, configurable: true, writable: true })
    vi.useFakeTimers()
    wrap(<ViewAsBar />, { ...VIEW_AS, expires_at: '2099-01-01T00:00:00.000Z' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 1000)
    })
    expect(assign).not.toHaveBeenCalled()
  })
})

describe('controls while viewing as a user', () => {
  const REASON = 'Not available while viewing as alice'
  beforeEach(() => {
    draftsApi.list.mockResolvedValue([{ id: 'd1', title: 'Private draft', posts: [], updated_at: '2026-11-01T10:00:00Z' }])
    tokensApi.list.mockResolvedValue({ tokens: [] })
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('disables create, duplicate and delete on the draft list, and does not call the API', async () => {
    wrap(<DraftList user={ADMIN} />)
    await screen.findByText('Private draft')
    for (const name of ['New draft', 'Duplicate draft', 'Delete draft']) {
      const button = screen.getByRole('button', { name })
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button).toHaveAccessibleDescription(REASON)
      await userEvent.click(button)
    }
    expect(draftsApi.create).not.toHaveBeenCalled()
    expect(draftsApi.remove).not.toHaveBeenCalled()
  })

  it('disables Share and Export with the message', () => {
    wrap(<><ShareLinkButton draftId="d1" /><ExportOptions draft={{ title: 't', posts: [{ id: 'p', text: 'x' }] }} /></>)
    for (const name of ['Share', 'Export']) {
      expect(screen.getByRole('button', { name })).toHaveAccessibleDescription(REASON)
    }
  })

  it('disables Create token on the API tokens page', async () => {
    wrap(<TokensPage />)
    await screen.findByText(/No tokens yet/)
    expect(screen.getByRole('button', { name: 'Create token' })).toHaveAccessibleDescription(REASON)
    // Enter in the name field submits the form: nothing is created.
    await userEvent.type(screen.getByRole('textbox'), 'agent{Enter}')
    expect(tokensApi.create).not.toHaveBeenCalled()
  })

  it('keeps the admin menu while viewing', async () => {
    wrap(<AppMenu user={ADMIN} />)
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
  })
})
