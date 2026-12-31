// Shared by the AdminFlagsPage test files: the flags API of the server and the page inside the admin area.
import { afterEach, beforeEach, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AdminLayout from '../../../src/pages/admin/AdminLayout.jsx'
import { ToastProvider } from '../../../src/ui/Toast'
import { applyFlags } from '../../../src/utils/skin.js'

export const flag = (name, value, audience = 'admin') => ({ name, value, audience, audiences: ['none', 'admin', 'all'], effective: audience === 'none' ? 'default' : value, values: ['default', 'rare'], default: 'default', meaning: '' })

export function flagsApi({ failPost = false, staleFirstPost = false, staleAlways = false } = {}) {
  let stale = staleFirstPost || staleAlways
  const state = { look: 'default', components: 'default', look_audience: 'admin', components_audience: 'admin' }
  const view = () => ({ flags: [flag('look', state.look, state.look_audience), flag('components', state.components, state.components_audience)] })
  return vi.fn(async (url, init = {}) => {
    if (String(url) !== '/api/admin/flags') return { ok: false, status: 404, json: async () => ({}) }
    if (init.method === 'POST') {
      if (stale) {
        stale = staleAlways
        return { ok: false, status: 403, json: async () => ({ error: 'Sign in again: admin changes on the web need a sign-in from the last 7 days.', code: 'sign_in_again' }) }
      }
      if (failPost) return { ok: false, status: 500, json: async () => ({ error: 'no' }) }
      const body = JSON.parse(init.body)
      if (body.value !== undefined) state[body.name] = body.value
      if (body.audience !== undefined) state[`${body.name}_audience`] = body.audience
    }
    return { ok: true, json: async () => view() }
  })
}

export function renderPage() {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/admin/flags']}>
        <Routes>
          <Route path="/admin/*" element={<AdminLayout />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>
  )
}

export function useFlagsPage() {
  beforeEach(() => {
    localStorage.clear()
    applyFlags(null)
    delete document.documentElement.dataset.skin
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    localStorage.clear()
  })
}
