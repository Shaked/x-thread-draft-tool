import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AdminLayout from '../../src/pages/admin/AdminLayout.jsx'

// The encryption keys page (#756): the status lines of GET /api/admin/status and the re-wrap (dry run, then apply).
const STATUS = (byMaster, extra = {}) => ({
  admin: true,
  data_keys: {
    sealing: 'on',
    masters_set: [{ master_no: 1, fingerprint: 'aaaaaaaaaaaaaaaa' }, { master_no: 2, fingerprint: 'bbbbbbbbbbbbbbbb' }],
    user_keys_by_master: byMaster,
    removable_masters: [],
    last_rewrap: null,
    ...extra
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('AdminKeysPage', () => {
  it('shows keys per master, checks first, then re-wraps and says the old variable can go', async () => {
    const user = userEvent.setup()
    let moved = false
    const fetchMock = vi.fn(async (url, init) => {
      const path = String(url)
      if (path === '/api/admin/status') {
        return { ok: true, json: async () => (moved ? STATUS({ 2: 3 }, { removable_masters: ['DRAFT_MASTER_KEY_1'], last_rewrap: { created_at: '2026-12-04T10:00:00Z', outcome: 'done', details: { rewrapped: 3 } } }) : STATUS({ 1: 3 })) }
      }
      if (path === '/api/admin/data-keys/rewrap') {
        const body = JSON.parse(init.body)
        if (body.dry_run) return { ok: true, json: async () => ({ dry_run: true, active_master: 2, to_rewrap: 3, no_master_set: {} }) }
        moved = true
        return { ok: true, json: async () => ({ dry_run: false, rewrapped: 3 }) }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter initialEntries={['/admin/keys']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>
    )
    expect(await screen.findByText('master 1: 3')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Encryption keys' })).toHaveAttribute('aria-current', 'page')
    await user.click(screen.getByRole('button', { name: 'Check what would move' }))
    expect(await screen.findByText(/3 user keys would move to master 2/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Re-wrap 3 user keys' }))
    expect(await screen.findByText('Re-wrapped 3 user keys. No draft was changed.')).toBeInTheDocument()
    expect(await screen.findByText(/DRAFT_MASTER_KEY_1 wraps no user key now/)).toBeInTheDocument()
    expect(screen.getByText('master 2: 3')).toBeInTheDocument()
    const writes = fetchMock.mock.calls.filter(([url]) => url === '/api/admin/data-keys/rewrap')
    expect(writes.map(([, init]) => JSON.parse(init.body).dry_run)).toEqual([true, false])
    expect(writes.every(([, init]) => init.headers['x-xt-admin'] === '1')).toBe(true)
  })
})
