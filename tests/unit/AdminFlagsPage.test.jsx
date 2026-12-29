import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import App from '../../src/App.jsx'
import AdminLayout from '../../src/pages/admin/AdminLayout.jsx'
import { ToastProvider } from '../../src/ui/Toast'
import { applyFlags, KIT_KEY, SKIN_KEY } from '../../src/utils/skin.js'

const flag = (name, value, audience = 'admin') => ({ name, value, audience, audiences: ['none', 'admin', 'all'], effective: audience === 'none' ? 'default' : value, values: ['default', 'rare'], default: 'default', meaning: '' })

function flagsApi({ failPost = false, staleFirstPost = false, staleAlways = false } = {}) {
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

function renderPage() {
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

describe('admin feature flags page', () => {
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

  it('shows the current look and components as chosen by default', async () => {
    vi.stubGlobal('fetch', flagsApi())
    renderPage()
    expect((await screen.findByRole('radio', { name: 'Purple' })).checked).toBe(true)
    expect(screen.getByRole('radio', { name: 'Plain components' }).checked).toBe(true)
  })

  it('saves the Rare UI look on the account, copies it to this device and applies it', async () => {
    const fetchMock = flagsApi()
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Rare UI' }))
    await waitFor(() => expect(document.documentElement.dataset.skin).toBe('rare'))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(post[1].body)).toEqual({ name: 'look', value: 'rare' })
    expect(post[1].headers['x-xt-admin']).toBe('1')
    expect(localStorage.getItem(SKIN_KEY)).toBe('rare')
    expect(screen.getByRole('radio', { name: 'Rare UI' }).checked).toBe(true)
  })

  it('sets the encryption flag of the account from the Old drafts section (#391)', async () => {
    const state = { look: 'default', components: 'default', encryption: 'shadow' }
    const fetchMock = vi.fn(async (url, init = {}) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        state[body.name] = body.value
      }
      return {
        ok: true,
        json: async () => ({
          flags: [
            flag('look', state.look),
            flag('components', state.components),
            { name: 'encryption', value: state.encryption, values: ['shadow', 'no', 'yes'], default: 'shadow', meaning: 'What the job does with old drafts.' }
          ]
        })
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    expect((await screen.findByRole('radio', { name: 'Keep a copy and check it (default)' })).checked).toBe(true)
    expect(screen.getByText('What the job does with old drafts.')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Delete the plain copy' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Delete the plain copy' }).checked).toBe(true))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(post[1].body)).toEqual({ name: 'encryption', value: 'yes' })
    expect(screen.getByText(/deletes the plain copy of old drafts/)).toBeInTheDocument()
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  it('sets the header flag from the Top bar section and tells the app to ask for its flags again (#961)', async () => {
    const state = { value: 'right', audience: 'admin' }
    const fetchMock = vi.fn(async (url, init = {}) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        if (body.value !== undefined) state.value = body.value
        if (body.audience !== undefined) state.audience = body.audience
      }
      return {
        ok: true,
        json: async () => ({
          flags: [flag('look', 'default'), flag('components', 'default'), { name: 'header', value: state.value, audience: state.audience, effective: state.value, values: ['right', 'left'], default: 'right', meaning: '' }]
        })
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    const changed = vi.fn()
    window.addEventListener('xt-flags-changed', changed)
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Top bar', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Menu on the right' }).checked).toBe(true)
    await user.click(screen.getByRole('radio', { name: 'Menu on the left' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Menu on the left' }).checked).toBe(true))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(post[1].body)).toEqual({ name: 'header', value: 'left' })
    expect(changed).toHaveBeenCalledTimes(1)
    window.removeEventListener('xt-flags-changed', changed)
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  it('sets the marks flag value and its audience from the Marks section (draft-marks Task 1)', async () => {
    const state = { value: 'off', audience: 'admin' }
    const fetchMock = vi.fn(async (url, init = {}) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        if (body.value !== undefined) state.value = body.value
        if (body.audience !== undefined) state.audience = body.audience
      }
      return {
        ok: true,
        json: async () => ({
          flags: [
            flag('look', 'default'),
            flag('components', 'default'),
            { name: 'marks', value: state.value, audience: state.audience, audiences: ['none', 'admin', 'all'], effective: state.value, values: ['off', 'on'], default: 'off', meaning: 'Mark mode in the editor.' }
          ]
        })
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Marks', level: 2 })).toBeInTheDocument()
    expect(screen.getByText('Mark mode in the editor: tap words to mark what an AI app should fix.')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Off' }).checked).toBe(true)
    await user.click(screen.getByRole('radio', { name: 'On' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'On' }).checked).toBe(true))
    const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(init.body))
    expect(posts()).toEqual([{ name: 'marks', value: 'on' }])
    await user.click(screen.getAllByRole('radio', { name: 'Everyone' }).at(-1))
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1]).toEqual({ name: 'marks', audience: 'all' })
    expect(document.documentElement.dataset.skin).toBe('default')
  })

  it('sets the mark_brush flag value and its audience from the Mark brush section (draft-marks-brush Task 1)', async () => {
    const state = { value: 'off', audience: 'admin' }
    const fetchMock = vi.fn(async (url, init = {}) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        if (body.value !== undefined) state.value = body.value
        if (body.audience !== undefined) state.audience = body.audience
      }
      return {
        ok: true,
        json: async () => ({
          flags: [
            flag('look', 'default'),
            flag('components', 'default'),
            { name: 'marks', value: 'off', audience: 'admin', audiences: ['none', 'admin', 'all'], effective: 'off', values: ['off', 'on'], default: 'off', meaning: 'Mark mode in the editor.' },
            { name: 'mark_brush', value: state.value, audience: state.audience, audiences: ['none', 'admin', 'all'], effective: state.value, values: ['off', 'on'], default: 'off', meaning: 'Swipe across words.' }
          ]
        })
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Mark brush', level: 2 })).toBeInTheDocument()
    expect(screen.getByText('Mark mode: swipe across words to mark them, and remove one word from a mark.')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: 'Mark brush' })
    expect(within(group).getByRole('radio', { name: 'Off' }).checked).toBe(true)
    await user.click(within(group).getByRole('radio', { name: 'On' }))
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Mark brush' })).getByRole('radio', { name: 'On' }).checked).toBe(true))
    const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(init.body))
    expect(posts()).toEqual([{ name: 'mark_brush', value: 'on' }])
    await user.click(screen.getAllByRole('radio', { name: 'Everyone' }).at(-1))
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1]).toEqual({ name: 'mark_brush', audience: 'all' })
  })

  it.each([
    ['slim_header', 'Slim editor header'],
    ['writing_rules', 'Writing rules'],
    ['mark_media', 'Mark media'],
    ['mark_kinds', 'Markers'],
    ['mark_hooks', 'Go in Mark mode']
  ])('sets the %s flag from the %s section without changing its audience', async (name, title) => {
    let value = 'off'
    const fetchMock = vi.fn(async (url, init = {}) => {
      if (init.method === 'POST') value = JSON.parse(init.body).value
      return { ok: true, json: async () => ({ flags: [flag('look', 'default'), flag('components', 'default'), { name, value, audience: 'admin', audiences: ['none', 'admin', 'all'], effective: value, values: ['off', 'on'], default: 'off', meaning: 'A shorter top bar.' }] }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    const group = await screen.findByRole('group', { name: title })
    expect(within(group).getByRole('radio', { name: 'Off' }).checked).toBe(true)
    await user.click(within(group).getByRole('radio', { name: 'On' }))
    await waitFor(() => expect(within(screen.getByRole('group', { name: title })).getByRole('radio', { name: 'On' }).checked).toBe(true))
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(init.body))).toEqual([{ name, value: 'on' }])
  })

  it('sets the mcp_write_card value from the MCP write card section (#984)', async () => {
    const state = { value: 'get_draft_only', audience: 'admin' }
    const fetchMock = vi.fn(async (url, init = {}) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        if (body.value !== undefined) state.value = body.value
      }
      return {
        ok: true,
        json: async () => ({
          flags: [
            flag('look', 'default'),
            flag('components', 'default'),
            { name: 'mcp_write_card', value: state.value, audience: state.audience, audiences: ['none', 'admin', 'all'], effective: state.value, values: ['get_draft_only', 'every_write'], default: 'get_draft_only', meaning: '' }
          ]
        })
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole('heading', { name: 'MCP write card', level: 2 })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'One card, at the end' }).checked).toBe(true)
    await user.click(screen.getByRole('radio', { name: 'A card after each save' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'A card after each save' }).checked).toBe(true))
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(init.body))
    expect(posts).toEqual([{ name: 'mcp_write_card', value: 'every_write' }])
  })

  it('shows every flag in order, each with its words, its choices and their layout', async () => {
    const offOn = ['Off', 'On']
    const expected = [
      ['look', 'Look', /^Colours, corner radius, shadows and motion/, ['Purple', 'Rare UI'], 'column'],
      ['components', 'Components', /^The real Rare UI components/, ['Plain components', 'Rare UI components'], 'column'],
      ['share_views', 'Share view log', 'Meaning of share_views', offOn, 'row'],
      ['encryption', 'Old drafts', 'Meaning of encryption', ['Keep a copy and check it (default)', 'Skip my old drafts', 'Delete the plain copy'], 'column'],
      ['header', 'Top bar', 'Where the menu button sits on signed-in pages. The audience says who gets the choice; everyone else has the menu on the right.', ['Menu on the right', 'Menu on the left'], 'column'],
      ['marks', 'Marks', 'Mark mode in the editor: tap words to mark what an AI app should fix.', offOn, 'row'],
      ['mark_brush', 'Mark brush', 'Mark mode: swipe across words to mark them, and remove one word from a mark.', offOn, 'row'],
      ['mark_media', 'Mark media', 'Mark mode: mark images and embedded posts, and ask the AI for media or a diagram.', offOn, 'row'],
      ['mark_kinds', 'Markers', 'Markers of your own next to the fixed mark kinds, and markers suggested from the notes of past marks.', offOn, 'row'],
      ['mark_hooks', 'Go in Mark mode', 'Save Grok Bots and send selected marks to one bot. Requires Marks.', offOn, 'row'],
      ['slim_header', 'Slim editor header', 'A shorter top bar in the editor, so more of the thread fits on a phone.', offOn, 'row'],
      ['writing_rules', 'Writing rules', 'Each account keeps its own list of rules, under Writing rules in the menu. In the editor, Check rules checks a draft against it.', offOn, 'row'],
      ['mcp_write_card', 'MCP write card', 'AI apps show a card after each save, or one card at the end, from get_draft.', ['One card, at the end', 'A card after each save'], 'column']
    ]
    const flags = expected.map(([name]) => ({ ...flag(name, 'off'), values: ['shadow', 'no', 'yes'], meaning: `Meaning of ${name}` }))
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ flags }) })))
    renderPage()
    await screen.findByRole('region', { name: 'Look' })
    const titles = expected.map(([, title]) => title)
    expect(screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent).filter((text) => titles.includes(text))).toEqual(titles)
    for (const [, title, words, choices, layout] of expected) {
      const section = within(screen.getByRole('region', { name: title }))
      expect(section.getByText(words)).toBeInTheDocument()
      const group = section.getByRole('group', { name: title })
      expect(within(group).getAllByRole('radio').map((radio) => radio.closest('label').textContent)).toEqual(choices)
      expect(group).toHaveClass(`ui-segmented--${layout}`)
    }
  })

  it('shows no Mark brush section when the server lists no mark_brush flag', async () => {
    vi.stubGlobal('fetch', flagsApi())
    renderPage()
    await screen.findByRole('radio', { name: 'Purple' })
    expect(screen.queryByRole('heading', { name: 'Mark brush' })).toBeNull()
  })

  it('shows no Marks section when the server lists no marks flag', async () => {
    vi.stubGlobal('fetch', flagsApi())
    renderPage()
    await screen.findByRole('radio', { name: 'Purple' })
    expect(screen.queryByRole('heading', { name: 'Marks' })).toBeNull()
  })

  it('shows no Top bar section when the server lists no header flag', async () => {
    vi.stubGlobal('fetch', flagsApi())
    renderPage()
    await screen.findByRole('radio', { name: 'Purple' })
    expect(screen.queryByRole('heading', { name: 'Top bar' })).toBeNull()
  })

  it('saves the Rare UI components apart from the look', async () => {
    vi.stubGlobal('fetch', flagsApi())
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Rare UI components' }))
    await waitFor(() => expect(localStorage.getItem(KIT_KEY)).toBe('rare'))
    expect(document.documentElement.dataset.skin).toBe('default')
    expect(screen.getByRole('link', { name: 'Rare UI' })).toHaveAttribute('href', 'https://rareui.com')
  })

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

  it('shows a failed audience change beside its flag and keeps the saved audience checked while waiting', async () => {
    const initial = flagsApi()
    let finish
    const write = new Promise((resolve) => { finish = resolve })
    const fetchMock = vi.fn((url, init) => init?.method === 'POST' ? write : initial(url, init))
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    const section = within(await screen.findByRole('region', { name: 'Components' }))
    const selected = section.getByRole('radio', { name: 'Admin only' })
    const next = section.getByRole('radio', { name: 'Everyone' })
    await user.click(next)
    expect(selected).toBeChecked()
    expect(next).toBeDisabled()
    await user.click(section.getByRole('radio', { name: 'Nobody' }))
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    finish({ ok: false, status: 500, json: async () => ({ error: 'Unavailable' }) })
    expect(await section.findByRole('alert')).toHaveTextContent('Could not save the flag (Unavailable). Nothing changed.')
    expect(selected).toBeChecked()
    expect(next).not.toBeChecked()
    expect(next).toBeEnabled()
    expect(within(screen.getByRole('region', { name: 'Look' })).queryByRole('alert')).toBeNull()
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

  it('sets the audience of the look from the page and says nothing else changed', async () => {
    const fetchMock = flagsApi()
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    renderPage()
    expect((await screen.findAllByRole('radio', { name: 'Admin only' })).every((radio) => radio.checked)).toBe(true)
    await user.click((await screen.findAllByRole('radio', { name: 'Everyone' }))[0])
    await waitFor(() => expect(screen.getAllByRole('radio', { name: 'Everyone' })[0].checked).toBe(true))
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(post[1].body)).toEqual({ name: 'look', audience: 'all' })
    expect(screen.getByRole('radio', { name: 'Purple' }).checked).toBe(true)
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

  it('a flag everyone has had for 30 days shows one line under its audience, with the label of its value (#975a)', async () => {
    const listed = { ...flag('look', 'rare', 'all'), chooser: 'admin', since: '2026-11-01T00:00:00.000Z', removable: true }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ flags: [listed, { ...flag('components', 'default'), removable: false }] }) })))
    renderPage()
    expect(await screen.findByText('Everyone has had “Rare UI” for 30 days or more. Remove this flag and keep that behaviour.')).toBeInTheDocument()
    expect(screen.getAllByText(/Everyone has had/)).toHaveLength(1)
  })

  it('no removal line for a flag that is not listed for removal', async () => {
    vi.stubGlobal('fetch', flagsApi())
    renderPage()
    await screen.findByRole('radio', { name: 'Purple' })
    expect(screen.queryByText(/Everyone has had/)).toBeNull()
  })
})
