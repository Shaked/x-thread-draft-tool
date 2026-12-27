import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom'
import AppMenu from '../../src/components/AppMenu.jsx'
import { authApi } from '../../src/utils/api'
import { CurrentUserContext } from '../../src/utils/currentUser'

vi.mock('../../src/utils/api', () => ({ authApi: { logout: vi.fn() } }))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

function renderMenu(user = { login: 'bob', admin: false }) {
  return render(
    <CurrentUserContext.Provider value={user}>
      <MemoryRouter>
        <div id="root">
          <AppMenu />
        </div>
      </MemoryRouter>
    </CurrentUserContext.Provider>
  )
}

describe('AppMenu', () => {
  beforeEach(() => {
    localStorage.clear()
    authApi.logout.mockResolvedValue({})
  })
  afterEach(() => {
    cleanup()
    document.documentElement.classList.remove('dialog-open')
  })

  it('is closed on load and opens on click with aria-expanded and an inert page', async () => {
    const user = userEvent.setup()
    renderMenu()
    const button = screen.getByRole('button', { name: 'Menu' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('app-menu')).toBeNull()
    expect(document.getElementById('root')).not.toHaveAttribute('inert')
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(document.getElementById('root')).toHaveAttribute('inert')
    expect(screen.getByRole('link', { name: 'Drafts' })).toHaveFocus()
  })

  it('closes on Escape, returns focus to the button and lifts inert', async () => {
    const user = userEvent.setup()
    renderMenu()
    const button = screen.getByRole('button', { name: 'Menu' })
    await user.click(button)
    await user.keyboard('{Escape}')
    expect(document.getElementById('app-menu')).toBeNull()
    expect(document.getElementById('root')).not.toHaveAttribute('inert')
    expect(button).toHaveFocus()
  })

  it('lists API tokens and Connected apps under Settings', async () => {
    const user = userEvent.setup()
    renderMenu()
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('link', { name: 'API tokens' })).toHaveAttribute('href', '/settings/tokens')
    expect(screen.getByRole('link', { name: 'Connected apps' })).toHaveAttribute('href', '/settings/apps')
  })

  it('lists Writing rules only for an account with the flag on (#1053)', async () => {
    const user = userEvent.setup()
    renderMenu({ login: 'bob', flags: { writing_rules: 'on' } })
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('link', { name: 'Writing rules' })).toHaveAttribute('href', '/settings/rules')
    cleanup()
    renderMenu({ login: 'bob', flags: { writing_rules: 'off' } })
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.queryByRole('link', { name: 'Writing rules' })).toBeNull()
  })

  it('lists Markers only for an account with the flags marks and mark_kinds on (#1148)', async () => {
    const user = userEvent.setup()
    renderMenu({ login: 'bob', flags: { marks: 'on', mark_kinds: 'on' } })
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('link', { name: 'Markers' })).toHaveAttribute('href', '/settings/markers')
    for (const flags of [{ marks: 'on', mark_kinds: 'off' }, { marks: 'off', mark_kinds: 'on' }]) {
      cleanup()
      renderMenu({ login: 'bob', flags })
      await user.click(screen.getByRole('button', { name: 'Menu' }))
      expect(screen.queryByRole('link', { name: 'Markers' })).toBeNull()
    }
  })

  // The app menu has one admin entry, "Admin" to /admin; the changelog and the rest live inside /admin (#551).
  it('gives the admin exactly one admin link, Admin to /admin, and no Changelog link', async () => {
    const user = userEvent.setup()
    renderMenu({ login: 'owner', admin: true, role: 'admin' })
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(links.filter((href) => href.startsWith('/admin'))).toEqual(['/admin'])
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
    expect(screen.queryByRole('link', { name: 'Changelog' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Admin' })).toBeNull()
  })

  it('shows the Admin link only for role admin (#282; the badge is in PageHeader)', async () => {
    const user = userEvent.setup()
    const { unmount } = renderMenu({ login: 'owner', admin: true, role: 'admin' })
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
    unmount()

    cleanup()
    const normal = renderMenu({ login: 'bob', role: 'user' })
    expect(screen.queryByText('Admin')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull()
    expect(screen.getAllByRole('link').filter((link) => link.getAttribute('href').startsWith('/admin'))).toEqual([])
    expect(normal.container.textContent).not.toMatch(/\bAdmin\b/)
  })

  it('has no changelog link for a normal user (#368)', async () => {
    const user = userEvent.setup()
    renderMenu({ login: 'bob' })
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.queryByRole('link', { name: 'Changelog' })).toBeNull()
  })

  it('closes when the close button, a drawer link or the scrim is used', async () => {
    const user = userEvent.setup()
    renderMenu()
    const open = () => user.click(screen.getByRole('button', { name: 'Menu' }))
    await open()
    await user.click(screen.getByRole('button', { name: 'Close menu' }))
    expect(document.getElementById('app-menu')).toBeNull()
    await open()
    await user.click(screen.getByRole('link', { name: 'API tokens' }))
    expect(document.getElementById('app-menu')).toBeNull()
    await open()
    await user.click(document.querySelector('.ui-dialog__scrim'))
    expect(document.getElementById('app-menu')).toBeNull()
  })

  it('closes on a route change and stays closed when going back', async () => {
    const user = userEvent.setup()
    const router = createMemoryRouter(
      [{ path: '*', element: <div id="root"><AppMenu /></div> }],
      { initialEntries: ['/a'] }
    )
    render(<RouterProvider router={router} />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(document.getElementById('app-menu')).not.toBeNull()
    // Navigate through the router, not a click, so no pointerdown closes the menu first.
    await act(async () => router.navigate('/b'))
    expect(document.getElementById('app-menu')).toBeNull()
    expect(document.getElementById('root')).not.toHaveAttribute('inert')
    expect(document.documentElement.classList.contains('dialog-open')).toBe(false)
    await act(async () => router.navigate(-1))
    expect(router.state.location.pathname).toBe('/a')
    expect(document.getElementById('app-menu')).toBeNull()
    expect(document.getElementById('root')).not.toHaveAttribute('inert')
    expect(document.documentElement.classList.contains('dialog-open')).toBe(false)
  })

  it('shows Theme and signs out through authApi.logout', async () => {
    const user = userEvent.setup()
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', { value: { ...original, assign }, writable: true })
    renderMenu()
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(authApi.logout).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'))
    Object.defineProperty(window, 'location', { value: original, writable: true })
  })
})
