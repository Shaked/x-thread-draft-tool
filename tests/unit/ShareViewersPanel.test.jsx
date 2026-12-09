import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'

// Fake answers only: alice and bob are signed in, every anonymous viewer is in 203.0.113.0/24, and one AI app.
const { shareViewsMock, clearShareViewsMock } = vi.hoisted(() => ({
  shareViewsMock: vi.fn(),
  clearShareViewsMock: vi.fn()
}))

vi.mock('../../src/utils/api', () => ({
  draftsApi: {
    shareViews: (...args) => shareViewsMock(...args),
    clearShareViews: (...args) => clearShareViewsMock(...args)
  }
}))

// What GET /api/auth/me answers for an account (#956): the share_views value it gets and whether the flag's audience covers it.
const covered = (value) => ({ role: 'user', flags: { share_views: value }, flags_covered: { share_views: true } })

import ShareViewersPanel from '../../src/components/ShareViewersPanel.jsx'

const NOW = Date.now()
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString()

const base = { link_ref: 'a1b2c3d4e5f60718', first_seen_at: ago(60), last_seen_at: ago(2) }

const FAKE = {
  total_views: 7,
  unique_viewers: 3,
  viewers: [
    // Signed-in rows carry an ip_prefix in these fake answers too, so the panel must hide it for them.
    { ...base, kind: 'user', login: 'alice', name: 'Alice Example', avatar_url: 'https://avatars.example.test/alice.png', device: 'desktop', country: 'IL', views: 4, ip_prefix: '203.0.113.0/24' },
    { ...base, kind: 'user', login: 'bob', name: 'Bob Example', avatar_url: null, device: 'phone', country: 'US', views: 2, last_seen_at: ago(30), ip_prefix: '203.0.113.0/24' },
    { ...base, kind: 'anonymous', ip_prefix: '203.0.113.0/24', device: 'phone', country: 'IL', views: 1, last_seen_at: ago(90) },
    { ...base, kind: 'app', link_ref: 'ffff000011112222', name: 'ClaudeBot, AI app', country: null, views: 3, last_seen_at: ago(5) }
  ]
}

const EMPTY = { total_views: 0, unique_viewers: 0, viewers: [] }

const ADMIN = { role: 'admin', ...covered('on') }

function renderPanel(user = ADMIN) {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <ConfirmProvider>
          <ShareViewersPanel draftId="draft-1" user={user} />
        </ConfirmProvider>
      </ToastProvider>
    </MemoryRouter>
  )
}

async function openPanel(user) {
  await user.click(screen.getByRole('button', { name: 'Viewers' }))
  return screen.findByRole('dialog', { name: 'Viewers' })
}

describe('ShareViewersPanel', () => {
  beforeEach(() => {
    shareViewsMock.mockReset().mockResolvedValue(FAKE)
    clearShareViewsMock.mockReset().mockResolvedValue({ ok: true, cleared: 7 })
  })

  afterEach(() => {
    cleanup()
  })

  // The audience of the share_views flag (#956) decides who sees the panel: /api/auth/me says whether it covers the account.
  it.each([
    ['none: nobody, not even the admin', { role: 'admin', flags: { share_views: 'off' }, flags_covered: { share_views: false } }, false],
    ['admin: not a normal owner', { role: 'user', flags: { share_views: 'off' }, flags_covered: { share_views: false } }, false],
    ['admin: the admin', { role: 'admin', flags: { share_views: 'on' }, flags_covered: { share_views: true } }, true],
    ['all: every owner, with recording on', covered('on'), true],
    ['all: every owner, with recording off', covered('off'), true],
    ['an answer with no flags: nobody', { role: 'admin' }, false]
  ])('audience %s', (_name, account, shown) => {
    renderPanel(account)
    expect(screen.queryByRole('button', { name: 'Viewers' }) !== null).toBe(shown)
    expect(shareViewsMock).not.toHaveBeenCalled()
  })

  it('shows the totals and one row per signed-in viewer, with the avatar and the name', async () => {
    const user = userEvent.setup()
    renderPanel()
    const dialog = await openPanel(user)

    expect(await within(dialog).findByText('7 views · 3 viewers')).toBeInTheDocument()
    expect(shareViewsMock).toHaveBeenCalledWith('draft-1')

    expect(within(dialog).getByText('Alice Example')).toBeInTheDocument()
    expect(within(dialog).getByText('Bob Example')).toBeInTheDocument()
    const aliceAvatar = within(dialog).getByText('Alice Example').closest('li').querySelector('img')
    expect(aliceAvatar).toHaveAttribute('src', 'https://avatars.example.test/alice.png')
    // Bob has no picture: a blank avatar, no image.
    expect(within(dialog).getByText('Bob Example').closest('li').querySelector('img')).toBeNull()
    expect(within(dialog).getByText('@alice')).toBeInTheDocument()
    // A signed-in viewer is never shown by IP prefix, even when the answer carries one.
    expect(within(dialog).getByText('Alice Example').closest('li').textContent).not.toContain('IP prefix')
    expect(within(dialog).getByText('Bob Example').closest('li').textContent).not.toContain('IP prefix')
  })

  it('shows an anonymous viewer with the country, device, time and IP prefix, never a raw IP', async () => {
    const user = userEvent.setup()
    renderPanel()
    const dialog = await openPanel(user)

    const row = (await within(dialog).findByText('Anonymous viewer')).closest('li')
    expect(within(row).getByText('Israel')).toBeInTheDocument()
    expect(within(row).getByText('Phone')).toBeInTheDocument()
    expect(within(row).getByText('1 h ago')).toBeInTheDocument()
    expect(within(row).getByText('203.0.113.0/24')).toBeInTheDocument()
    expect(dialog.textContent).not.toMatch(/203\.0\.113\.\d{1,3}(?!\/)/)
  })

  it('collapses apps and bots, and lists them when opened, outside the totals', async () => {
    const user = userEvent.setup()
    renderPanel()
    const dialog = await openPanel(user)

    const summary = await within(dialog).findByText('Apps and bots (1)')
    const details = summary.closest('details')
    expect(details.open).toBe(false)

    // The main list (not the one inside the collapsed section) has no app rows.
    const mainList = dialog.querySelector('.viewers > .viewers__list')
    expect(mainList).not.toBeNull()
    expect(mainList.textContent).not.toContain('ClaudeBot, AI app')
    // The app row appears once in the dialog: only in the collapsed list.
    expect(dialog.textContent.split('ClaudeBot, AI app').length - 1).toBe(1)

    await user.click(summary)
    expect(details.open).toBe(true)
    expect(within(details).getByText('ClaudeBot, AI app')).toBeInTheDocument()
    expect(within(details).getByText('Listed here, not counted in the totals.')).toBeInTheDocument()
  })

  it('asks before it clears, and clears when the owner confirms', async () => {
    const user = userEvent.setup()
    renderPanel()
    const dialog = await openPanel(user)
    await within(dialog).findByText('Alice Example')

    await user.click(within(dialog).getByRole('button', { name: 'Clear' }))
    const confirm = await screen.findByRole('dialog', { name: 'Clear the viewers?' })
    expect(clearShareViewsMock).not.toHaveBeenCalled()
    await user.click(within(confirm).getByRole('button', { name: 'Clear viewers' }))

    await waitFor(() => expect(clearShareViewsMock).toHaveBeenCalledWith('draft-1'))
    expect(await within(dialog).findByText('No one has opened a share link yet')).toBeInTheDocument()
    expect(within(dialog).queryByText('Alice Example')).toBeNull()
  })

  it('keeps the views when the owner cancels the clear', async () => {
    const user = userEvent.setup()
    renderPanel()
    const dialog = await openPanel(user)
    await within(dialog).findByText('Alice Example')

    await user.click(within(dialog).getByRole('button', { name: 'Clear' }))
    const confirm = await screen.findByRole('dialog', { name: 'Clear the viewers?' })
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))

    expect(clearShareViewsMock).not.toHaveBeenCalled()
    expect(within(dialog).getByText('Alice Example')).toBeInTheDocument()
  })

  it('shows an alert with a retry when the list cannot be read, and the retry works', async () => {
    shareViewsMock.mockReset().mockRejectedValueOnce(new Error('Server down')).mockResolvedValueOnce(FAKE)
    const user = userEvent.setup()
    renderPanel()
    const dialog = await openPanel(user)

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('Could not load the viewers.')

    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await within(dialog).findByText('Alice Example')).toBeInTheDocument()
    expect(shareViewsMock).toHaveBeenCalledTimes(2)
  })

  it('says nothing is recorded, not that nobody opened a link, when the share-view switch is off', async () => {
    shareViewsMock.mockReset().mockResolvedValue(EMPTY)
    const user = userEvent.setup()
    renderPanel(covered('off'))
    const dialog = await openPanel(user)

    expect(await within(dialog).findByText('No recorded opens')).toBeInTheDocument()
    expect(within(dialog).getByText('Opens are recorded only while the share-view log is on.')).toBeInTheDocument()
    expect(within(dialog).queryByText('No one has opened a share link yet')).toBeNull()
  })

  it('warns that recording is off, and keeps the list it already has', async () => {
    const user = userEvent.setup()
    renderPanel(covered('off'))
    const dialog = await openPanel(user)

    expect(await within(dialog).findByText(/Recording is off/)).toBeInTheDocument()
    expect(within(dialog).getByText('Alice Example')).toBeInTheDocument()
  })

  it('says nobody has opened a link when the switch is on and the list is empty', async () => {
    shareViewsMock.mockReset().mockResolvedValue(EMPTY)
    const user = userEvent.setup()
    renderPanel()
    const dialog = await openPanel(user)

    expect(await within(dialog).findByText('No one has opened a share link yet')).toBeInTheDocument()
    expect(within(dialog).queryByText('No recorded opens')).toBeNull()
    expect(within(dialog).queryByText(/Recording is off/)).toBeNull()
  })

  it('shows an empty state and a disabled Clear when nobody has opened a link', async () => {
    shareViewsMock.mockReset().mockResolvedValue(EMPTY)
    const user = userEvent.setup()
    renderPanel()
    const dialog = await openPanel(user)

    expect(await within(dialog).findByText('No one has opened a share link yet')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Clear' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('gives names and text their own direction, so Hebrew reads right to left in an RTL page', async () => {
    shareViewsMock.mockReset().mockResolvedValue({
      total_views: 1,
      unique_viewers: 1,
      viewers: [{ ...base, kind: 'user', login: 'shira', name: 'שירה כהן', avatar_url: null, device: 'desktop', country: 'IL', views: 1 }]
    })
    const user = userEvent.setup()
    render(
      <div dir="rtl" lang="he">
        <MemoryRouter>
          <ToastProvider>
            <ConfirmProvider>
              <ShareViewersPanel draftId="draft-1" user={ADMIN} />
            </ConfirmProvider>
          </ToastProvider>
        </MemoryRouter>
      </div>
    )
    await user.click(screen.getByRole('button', { name: 'Viewers' }))
    const dialog = await screen.findByRole('dialog', { name: 'Viewers' })

    const name = await within(dialog).findByText('שירה כהן')
    expect(name).toHaveAttribute('dir', 'auto')
    expect(within(dialog).getByText('@shira')).toHaveAttribute('dir', 'ltr')
  })
})
