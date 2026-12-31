import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { KIT_KEY, SKIN_KEY } from '../../src/utils/skin.js'
import { flag, flagsApi, renderPage, useFlagsPage } from './helpers/flagsPage.jsx'

describe('admin feature flags page', () => {
  useFlagsPage()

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
