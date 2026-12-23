import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AdminLayout from '../../src/pages/admin/AdminLayout.jsx'
import { ToastProvider } from '../../src/ui/Toast'

// "Try again" on the admin pages asks the server again and shows the page once the data loads.
const STATS = { users: 12, signups_by_day: [] }
const FLAG = { name: 'look', value: 'default', audience: 'admin', audiences: ['none', 'admin', 'all'], effective: 'default', values: ['default', 'rare'], default: 'default', meaning: '' }
const metrics = (url) => (url.includes('/series') ? { grain: 'hour', points: [] } : { metrics: [] })

const PAGES = [
  ['/admin', 'Could not load the statistics.', /^\/api\/admin\/stats$/, () => ({ stats: STATS }), 'Signups per day'],
  ['/admin/metrics', 'Could not load the metrics.', /^\/api\/admin\/metrics(\/series)?\?/, metrics, 'By route'],
  ['/admin/flags', 'Could not load the feature flags.', /^\/api\/admin\/flags$/, () => ({ flags: [FLAG] }), 'Look'],
  ['/admin/users', 'Could not load the users.', /^\/api\/admin\/users/, () => ({ users: [], next_cursor: null }), 'No users match.']
]

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Try again on an admin page', () => {
  it.each(PAGES)('%s loads after a failed load', async (path, message, endpoint, body, loaded) => {
    let down = true
    const fetchMock = vi.fn(async (url) =>
      endpoint.test(String(url)) && !down ? { ok: true, json: async () => body(String(url)) } : { ok: false, status: 500, json: async () => ({}) }
    )
    vi.stubGlobal('fetch', fetchMock)
    const calls = () => fetchMock.mock.calls.filter(([url]) => endpoint.test(String(url))).length
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/admin/*" element={<AdminLayout />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    )
    expect(await screen.findByText(message)).toBeInTheDocument()
    const before = calls()
    down = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(message)).toBeNull())
    expect((await screen.findAllByText(loaded)).length).toBeGreaterThan(0)
    expect(calls()).toBeGreaterThan(before)
  })
})
