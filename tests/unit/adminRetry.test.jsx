import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AdminLayout from '../../src/pages/admin/AdminLayout.jsx'
import { ToastProvider } from '../../src/ui/Toast'

// "Try again" on the admin pages asks the server again and shows the page once the data loads.
const STATS = { users: 12, signups_by_day: [] }
const FLAG = { name: 'look', value: 'default', audience: 'admin', audiences: ['none', 'admin', 'all'], effective: 'default', values: ['default', 'rare'], default: 'default', meaning: '' }
const USER = { id: 'u1', login: 'ada', name: 'Ada Example', protected: true, api_tokens: [], connected_apps: [] }
const KEYS = { data_keys: { sealing: 'on', masters_set: [], user_keys_by_master: {}, removable_masters: [], last_rewrap: null } }
const COUNTS = { rows: 2, plain: 0, current: 2, older: 0, with_backup: 0, restored_backup: 0, locked_with_backup: 0 }
const ENCRYPTION = { modes: { shadow: 0, no: 0, yes: 0 }, tables: { drafts: COUNTS, draft_revisions: COUNTS, draft_post_versions: COUNTS }, total: COUNTS, users: [], users_truncated: false }
const finding = (area) => ({ area, value: null, baseline: null, ci: null })
const SUMMARY = { text: 'Nothing is over its limit.', findings: [finding('ci'), finding('speed'), finding('deploys')] }
const metrics = (url) => (url.includes('/series') ? { grain: 'hour', points: [] } : { metrics: [] })

const PAGES = [
  ['/admin', 'Could not load the statistics.', /^\/api\/admin\/stats$/, () => ({ stats: STATS }), 'Signups per day'],
  ['/admin/metrics', 'Could not load the metrics.', /^\/api\/admin\/metrics(\/series)?\?/, metrics, 'By route'],
  ['/admin/flags', 'Could not load the feature flags.', /^\/api\/admin\/flags$/, () => ({ flags: [FLAG] }), 'Look'],
  ['/admin/users', 'Could not load the users.', /^\/api\/admin\/users/, () => ({ users: [], next_cursor: null }), 'No users match.'],
  ['/admin/users/u1', 'Could not load the user.', /^\/api\/admin\/users\/u1$/, () => ({ user: USER }), 'Ada Example'],
  ['/admin/keys', 'Could not load the encryption key status.', /^\/api\/admin\/status$/, () => KEYS, 'Last re-wrap']
]

// A section with its own box on a page whose other data did load: [path, message, endpoint, body, loaded text, the page's endpoint, its body].
const SECTIONS = [
  ['/admin/metrics', 'Could not load the delivery numbers.', /^\/api\/admin\/metrics\/(summary|events)\?/, (url) => (url.includes('/summary') ? SUMMARY : { events: [] }), 'Nothing is over its limit.', /^\/api\/admin\/metrics(\/series)?\?/, metrics],
  ['/admin/keys', 'Could not load the encryption statistics.', /^\/api\/admin\/encryption$/, () => ENCRYPTION, 'Encryption of stored drafts', /^\/api\/admin\/status$/, () => KEYS]
]

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Try again on an admin page', () => {
  it.each([...PAGES, ...SECTIONS])('%s loads after a failed load: %s', async (path, message, endpoint, body, loaded, pageEndpoint, pageBody) => {
    let down = true
    const fetchMock = vi.fn(async (url) => {
      const address = String(url)
      if (pageEndpoint?.test(address)) return { ok: true, json: async () => pageBody(address) }
      return endpoint.test(address) && !down ? { ok: true, json: async () => body(address) } : { ok: false, status: 500, json: async () => ({}) }
    })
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
