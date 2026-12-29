import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AdminLayout from '../../src/pages/admin/AdminLayout.jsx'
import AdminStatsPage from '../../src/pages/admin/AdminStatsPage.jsx'
import App from '../../src/App.jsx'

const STATS = {
  users: 12, users_suspended: 1, drafts: 40, published_drafts: 9, posts: 130, images: 7, api_tokens_active: 3, connected_apps: 2,
  share_links_active: 4, mcp_calls_24h: 210, mcp_calls_7d: 1500, active_users_24h: 5, active_users_7d: 9,
  signups_by_day: [{ day: '2026-11-24', signups: 2 }, { day: '2026-11-25', signups: 0 }]
}

function answer(me, stats = STATS) {
  return vi.fn(async (url) => {
    const path = String(url)
    if (path === '/api/auth/me') return { ok: true, json: async () => me }
    if (path === '/api/admin/stats') return { ok: true, json: async () => ({ stats }) }
    return { ok: false, status: 404, json: async () => ({}) }
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.pushState({}, '', '/')
})

describe('admin shell', () => {
  it('shows the statistics, recent UTC signups and every admin destination', async () => {
    const fetchMock = answer({})
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>
    )
    expect(await screen.findByText('Active users, 24 hours')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Recent operations' })).not.toBeInTheDocument()
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/admin/stats')
    expect(call[1].headers['x-xt-admin']).toBe('1')
    const chart = screen.getByRole('figure')
    expect(within(chart).getByText('Signups by day')).toBeVisible()
    expect(within(chart).getByLabelText('2026-11-24')).toHaveTextContent('24')
    expect(within(chart).getByLabelText('2026-11-25')).toHaveTextContent('25')
    expect(Array.from(chart.querySelectorAll('rect'), (bar) => bar.getAttribute('height'))).toEqual(['100', '0'])
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(screen.getByRole('link', { name: 'Statistics' })).toHaveAttribute('aria-current', 'page')
    for (const name of ['Metrics', 'Feature flags', 'Encryption keys', 'Changelog', 'Users', 'Audit log']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument()
    }
  })

  it('lists recent Go results with UTC seconds and only the available response codes', async () => {
    const recent_operations = [
      { at: '2026-11-25T14:13:12.345+02:00', name: 'Go', status: 'webhook_error', detail: 'The webhook failed. Try again.', http_status: 502, webhook_status: 503 },
      { at: '2026-11-25T12:12:10Z', name: 'Go', status: 'not_configured', detail: 'Set up the webhook.', http_status: 409, webhook_status: null }
    ]
    vi.stubGlobal('fetch', answer({}, { ...STATS, recent_operations }))
    render(<AdminStatsPage />)
    const section = await screen.findByRole('region', { name: 'Recent operations' })
    const rows = within(section).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    const latest = within(rows[0])
    expect(latest.getByText('Go')).toBeVisible()
    expect(latest.getByText('2026-11-25 12:13:12 UTC')).toHaveAttribute('datetime', recent_operations[0].at)
    expect(latest.getByText('The webhook failed. Try again.')).toBeVisible()
    expect(latest.getByText('App HTTP 502')).toBeVisible()
    expect(latest.getByText('Webhook HTTP 503')).toBeVisible()
    expect(within(rows[1]).getByText('App HTTP 409')).toBeVisible()
    expect(rows[1]).not.toHaveTextContent('Webhook HTTP')
    expect(section).not.toHaveTextContent(/webhook_error|not_configured/)
  })

  it('omits recent operations when no events have been recorded', async () => {
    vi.stubGlobal('fetch', answer({}, { ...STATS, recent_operations: [] }))
    render(<AdminStatsPage />)
    expect(await screen.findByText('Active users, 24 hours')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Recent operations' })).not.toBeInTheDocument()
  })

  it('the Changelog entry opens the changelog inside the admin shell (#484)', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const path = String(url)
      if (path === '/api/auth/me') return { ok: true, json: async () => ({}) }
      if (path === '/api/admin/stats') return { ok: true, json: async () => ({ stats: STATS }) }
      if (path.startsWith('/api/changelog?')) {
        return { ok: true, json: async () => ({ entries: [{ id: '20261125-100000-shell', date: '2026-11-25T10:00:00Z', title: 'Shell change', summary: 'Shown in the admin shell.', area: 'Admin' }], next: null }) }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    }))
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>
    )
    await user.click(await screen.findByRole('link', { name: 'Changelog' }))
    expect(await screen.findByText('Shown in the admin shell.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Changelog', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Changelog' })).toHaveAttribute('aria-current', 'page')
  })

  it('opens the users page from the menu', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (String(url) === '/api/admin/users' ? { ok: true, json: async () => ({ users: [], next_cursor: null }) } : { ok: false, status: 404, json: async () => ({}) })))
    render(
      <MemoryRouter initialEntries={['/admin/users']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>
    )
    expect(await screen.findByText('No users match.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Users' })).toHaveAttribute('aria-current', 'page')
  })

  it('shows an error with a retry when the numbers do not load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })))
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the statistics.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('admin route in the app', () => {
  it('sends a normal user from /admin to / and shows no admin text', async () => {
    window.history.pushState({}, '', '/admin')
    vi.stubGlobal('fetch', answer({ user: { login: 'bob', role: 'user' } }))
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(document.body.textContent).not.toMatch(/Statistics|Audit log|Admin/)
  })

  it('opens the admin area for the admin', async () => {
    window.history.pushState({}, '', '/admin')
    vi.stubGlobal('fetch', answer({ user: { login: 'shaked', role: 'admin', admin: true } }))
    render(<App />)
    expect(await screen.findByText('Active users, 24 hours')).toBeInTheDocument()
  })
})
