import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../../src/App.jsx'
import { ToastProvider } from '../../src/ui/Toast'
import { KIT_KEY, SKIN_KEY } from '../../src/utils/skin.js'
import { flag, flagsApi, renderPage, useFlagsPage } from './helpers/flagsPage.jsx'

describe('admin feature flags page: the sign-in and the look of the account', () => {
  useFlagsPage()

  it('an old sign-in opens the sign-in pop-up; signing in saves the flag once by itself and a toast says saved (#552)', async () => {
    const fetchMock = flagsApi({ staleFirstPost: true })
    vi.stubGlobal('fetch', fetchMock)
    const popup = { closed: false }
    const open = vi.fn(() => popup)
    vi.stubGlobal('open', open)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Rare UI' }))
    const dialog = await screen.findByRole('dialog', { name: 'Sign in again to save' })
    expect(document.body.textContent).not.toMatch(/Could not save the flag|Nothing changed/)
    await user.click(screen.getByRole('button', { name: 'Sign in with GitHub' }))
    expect(open).toHaveBeenCalledWith('/api/auth/login?popup=1', 'xt-signin', expect.any(String))
    popup.closed = true
    expect(await screen.findByText('Flag saved.')).toBeInTheDocument()
    expect(dialog).not.toBeInTheDocument()
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts).toHaveLength(2)
    expect(JSON.parse(posts[1][1].body)).toEqual({ name: 'look', value: 'rare' })
    expect(localStorage.getItem(SKIN_KEY)).toBe('rare')
    expect(document.body.textContent).not.toMatch(/Sign in again: admin changes/)
  })

  it('cancelling the sign-in pop-up saves nothing and shows a plain message, not the server text', async () => {
    const fetchMock = flagsApi({ staleFirstPost: true })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Rare UI' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText(/You did not sign in, so nothing changed/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/last 7 days/)
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    expect(localStorage.getItem(SKIN_KEY)).not.toBe('rare')
  })

  it('closing the pop-up without signing in (the repeat is refused again) shows a plain message, never the server text', async () => {
    const fetchMock = flagsApi({ staleAlways: true })
    vi.stubGlobal('fetch', fetchMock)
    const popup = { closed: false }
    vi.stubGlobal('open', vi.fn(() => popup))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Rare UI' }))
    await user.click(await screen.findByRole('button', { name: 'Sign in with GitHub' }))
    popup.closed = true
    expect(await screen.findByText('You did not sign in, so nothing changed.')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/last 7 days|Could not save the flag/)
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2)
  })

  it('a blocked pop-up keeps the dialog open with a plain notice', async () => {
    vi.stubGlobal('fetch', flagsApi({ staleFirstPost: true }))
    vi.stubGlobal('open', vi.fn(() => null))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Rare UI' }))
    await user.click(await screen.findByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByText(/blocked the pop-up/)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Sign in again to save' })).toBeInTheDocument()
  })

  it('changes nothing on this device when the account save fails', async () => {
    vi.stubGlobal('fetch', flagsApi({ failPost: true }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Rare UI' }))
    expect(await screen.findByText('Could not save the flag (no). Nothing changed.')).toBeInTheDocument()
    expect(localStorage.getItem(SKIN_KEY)).not.toBe('rare')
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  const appWith = (user) => {
    window.history.pushState({}, '', '/')
    vi.stubGlobal('fetch', vi.fn(async (url) => (String(url) === '/api/auth/me' ? { ok: true, json: async () => ({ user }) } : { ok: true, json: async () => ({ drafts: [] }) })))
    render(<App />)
  }

  it('a signed-in normal user gets the default look and /settings/flags goes to the drafts page, whatever is stored on the device', async () => {
    localStorage.setItem(SKIN_KEY, 'rare')
    localStorage.setItem(KIT_KEY, 'rare')
    window.history.pushState({}, '', '/settings/flags')
    vi.stubGlobal('fetch', vi.fn(async (url) => (String(url) === '/api/auth/me' ? { ok: true, json: async () => ({ user: { login: 'bob', role: 'user', flags: { look: 'default', components: 'default' } } }) } : { ok: true, json: async () => ({ drafts: [] }) })))
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(document.documentElement.dataset.skin).toBe('default')
    expect(localStorage.getItem(SKIN_KEY)).toBe('default')
    expect(document.body.textContent).not.toMatch(/Feature flags/)
    window.history.pushState({}, '', '/')
  })

  it('a normal user whose flags audience is all gets the Rare UI look from the server', async () => {
    localStorage.setItem(SKIN_KEY, 'default')
    appWith({ login: 'bob', role: 'user', flags: { look: 'rare', components: 'rare' } })
    await waitFor(() => expect(document.documentElement.dataset.skin).toBe('rare'))
    expect(localStorage.getItem(SKIN_KEY)).toBe('rare')
    expect(localStorage.getItem(KIT_KEY)).toBe('rare')
  })

  it('the admin gets the look the server gives, over an older stored value', async () => {
    localStorage.setItem(SKIN_KEY, 'rare')
    appWith({ login: 'shaked', role: 'admin', admin: true, flags: { look: 'default', components: 'default' } })
    await waitFor(() => expect(localStorage.getItem(SKIN_KEY)).toBe('default'))
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  it('an admin viewing as a normal account gets the default look and components of that account, not the admin\'s (#956)', async () => {
    localStorage.setItem(SKIN_KEY, 'rare')
    localStorage.setItem(KIT_KEY, 'rare')
    appWith({
      login: 'alice',
      role: 'admin',
      view_as: { login: 'alice', user_id: 'u1', expires_at: '2099-01-01T00:00:00.000Z' },
      actor: { login: 'shaked' },
      flags: { look: 'default', components: 'default' }
    })
    await waitFor(() => expect(localStorage.getItem(SKIN_KEY)).toBe('default'))
    expect(document.documentElement.dataset.skin).toBe('default')
    expect(localStorage.getItem(KIT_KEY)).toBe('default')
  })

  it('asks /api/auth/me again after a flag is saved, so the Viewers panel sees the new flags (#956)', async () => {
    let me = 0
    const state = { look: 'default', components: 'default' }
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      if (String(url) === '/api/auth/me') {
        me += 1
        return { ok: true, json: async () => ({ user: { login: 'shaked', role: 'admin', admin: true, flags: { look: me > 1 ? 'rare' : 'default', components: 'default' } } }) }
      }
      if (String(url) === '/api/admin/flags') {
        if (init.method === 'POST') state.look = JSON.parse(init.body).value ?? state.look
        return { ok: true, json: async () => ({ flags: [flag('look', state.look), flag('components', 'default')] }) }
      }
      return { ok: true, json: async () => ({ drafts: [] }) }
    }))
    window.history.pushState({}, '', '/admin/flags')
    const user = userEvent.setup()
    render(<ToastProvider><App /></ToastProvider>)
    await user.click(await screen.findByRole('radio', { name: 'Rare UI' }))
    await waitFor(() => expect(me).toBeGreaterThan(1))
    await waitFor(() => expect(document.documentElement.dataset.skin).toBe('rare'))
    window.history.pushState({}, '', '/')
  })

  it('the admin gets the default look on this device when the audience is none, though the stored value is rare', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ flags: [flag('look', 'rare', 'none'), flag('components', 'default')] }) })))
    renderPage()
    expect((await screen.findByRole('radio', { name: 'Rare UI' })).checked).toBe(true)
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  it('applies the account values to this device when the page loads', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ flags: [flag('look', 'rare'), flag('components', 'rare')] }) })))
    renderPage()
    expect((await screen.findByRole('radio', { name: 'Rare UI' })).checked).toBe(true)
    expect(document.documentElement.dataset.skin).toBe('rare')
    expect(localStorage.getItem(KIT_KEY)).toBe('rare')
  })
})
