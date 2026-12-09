import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, waitFor, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DraftEditor from '../../src/pages/DraftEditor.jsx'
import { authApi, draftsApi } from '../../src/utils/api'
import { clear as idbClear } from 'idb-keyval'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'
import { beginUpload, endUpload } from '../../src/utils/pendingUploads'

// Live updates (#363): the open editor asks the server for newer versions, with the rate, pause and stop rules.
vi.mock('../../src/utils/api', () => ({
  draftsApi: { get: vi.fn(), update: vi.fn(), check: vi.fn(), publish: vi.fn() },
  authApi: { login: vi.fn(), loginWithX: vi.fn(), providers: vi.fn() }
}))
vi.mock('idb-keyval', () => {
  const store = new Map()
  return {
    set: vi.fn(async (key, value) => void store.set(key, value)),
    get: vi.fn(async key => store.get(key)),
    del: vi.fn(async key => void store.delete(key)),
    clear: async () => store.clear()
  }
})
vi.mock('../../src/components/ThreadComposer', () => ({ default: ({ readOnly }) => <div data-testid="composer" data-readonly={String(readOnly)} /> }))
vi.mock('../../src/components/ShareLinkButton', () => ({ default: () => null }))
vi.mock('../../src/components/ExportOptions', () => ({ default: () => null }))

const DRAFT = { id: 'd1', title: 'Draft one', version: 3, posts: [{ id: 'p1', text: 'hello', images: [] }] }
const UNCHANGED = { changed: false }

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

function renderEditor() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/draft/d1']}>
        <ConfirmProvider>
          <Routes>
            <Route path="/draft/:id" element={<DraftEditor user={{ login: 'owner' }} />} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    </ToastProvider>
  )
}

async function advance(ms) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

const typer = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime, delay: null })

describe('DraftEditor live updates (#363)', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await idbClear()
    setVisibility('visible')
    localStorage.clear()
    authApi.providers.mockResolvedValue({ github: true, x: false })
    draftsApi.get.mockResolvedValue(structuredClone(DRAFT))
    draftsApi.check.mockResolvedValue(UNCHANGED)
    draftsApi.update.mockImplementation(async (_id, patch) => ({ ...DRAFT, ...patch, version: 4 }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    setVisibility('visible')
    vi.useRealTimers()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('checks every 4 s with the version it holds, as If-None-Match', async () => {
    renderEditor()
    await screen.findByLabelText('Draft title')

    await advance(4000)
    expect(draftsApi.check).toHaveBeenCalledTimes(1)
    expect(draftsApi.check).toHaveBeenLastCalledWith('d1', 3)

    await advance(4000)
    expect(draftsApi.check).toHaveBeenCalledTimes(2)
  })

  it('#909: a check that answers 401 shows the signed-out banner without a save and stops the checks', async () => {
    draftsApi.check.mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }))
    renderEditor()
    await screen.findByLabelText('Draft title')

    await advance(4000)
    expect(await screen.findByText(/You are signed out/)).toBeInTheDocument()
    expect(draftsApi.update).not.toHaveBeenCalled()

    await advance(30000)
    expect(draftsApi.check).toHaveBeenCalledTimes(1)
  })

  it('#908: the signed-out banner offers GitHub, and X when providers says x:true', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: true })
    draftsApi.check.mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }))
    renderEditor()
    await screen.findByLabelText('Draft title')
    await advance(4000)
    const banner = await screen.findByRole('alert')
    expect(within(banner).getByRole('button', { name: 'Sign in with GitHub' })).toBeInTheDocument()
    const xButton = await within(banner).findByRole('button', { name: 'Sign in with X' })
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime, delay: null }).click(xButton)
    expect(authApi.loginWithX).toHaveBeenCalledTimes(1)
  })

  it('#908: the signed-out banner offers GitHub alone when providers says x:false', async () => {
    draftsApi.check.mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }))
    renderEditor()
    await screen.findByLabelText('Draft title')
    await advance(4000)
    const banner = await screen.findByRole('alert')
    await waitFor(() => expect(authApi.providers).toHaveBeenCalled())
    expect(within(banner).getByRole('button', { name: 'Sign in with GitHub' })).toBeInTheDocument()
    expect(within(banner).queryByRole('button', { name: 'Sign in with X' })).not.toBeInTheDocument()
  })

  it('#909: checks start again after a later save works and clears the banner', async () => {
    draftsApi.check.mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }))
    draftsApi.update.mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    await advance(4000)
    expect(await screen.findByText(/You are signed out/)).toBeInTheDocument()
    expect(draftsApi.check).toHaveBeenCalledTimes(1)

    const user = typer()
    await user.type(title, 'x')
    await advance(2000)
    await user.type(title, 'y')
    await advance(2000)
    await waitFor(() => expect(screen.queryByText(/You are signed out/)).not.toBeInTheDocument())
    await advance(8000)
    expect(draftsApi.check.mock.calls.length).toBeGreaterThan(1)
  })

  it('#939: a save the server refuses with 400 shows its message and the page is not saved', async () => {
    draftsApi.update.mockRejectedValueOnce(Object.assign(new Error('A post has more than 4 images.'), { status: 400 }))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    const user = typer()
    await user.type(title, 'x')
    await advance(2000)
    expect(await screen.findByText(/A post has more than 4 images\./)).toBeInTheDocument()
    expect(screen.getByText('Not saved')).toBeInTheDocument()
    await user.type(title, 'y')
    await advance(2000)
    await waitFor(() => expect(screen.queryByText(/A post has more than 4 images\./)).not.toBeInTheDocument())
  })

  it('#911: a published draft is read-only: title, posts and the lock button are disabled', async () => {
    draftsApi.get.mockResolvedValue({ ...structuredClone(DRAFT), is_published: true })
    renderEditor()
    expect(await screen.findByLabelText('Draft title')).toBeDisabled()
    expect(screen.getByTestId('composer')).toHaveAttribute('data-readonly', 'true')
    expect(screen.getByRole('button', { name: 'Lock this draft' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText(/This draft has been published/)).toBeInTheDocument()
  })

  it('#911: a save that raced a publish (409) says to duplicate, freezes the editor and keeps no browser copy', async () => {
    draftsApi.update.mockRejectedValueOnce(Object.assign(new Error('This draft is published. Duplicate it to edit.'), { status: 409 }))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    await typer().type(title, 'x')
    await advance(2000)
    expect(await screen.findByText(/This draft is published\. Duplicate it to edit\./)).toBeInTheDocument()
    expect(screen.getByLabelText('Draft title')).toBeDisabled()
    expect(screen.getByTestId('composer')).toHaveAttribute('data-readonly', 'true')
    const { set } = await import('idb-keyval')
    expect(set.mock.calls.filter(([key, value]) => key === 'draft-d1' && value.title === 'Draft onex')).toEqual([])
  })

  it('#911: a save that raced a publish (412 with a published draft) says to duplicate and merges nothing', async () => {
    draftsApi.update.mockRejectedValueOnce(Object.assign(new Error('stale'), { status: 412, version: 4, draft: { ...DRAFT, is_published: true, version: 4 } }))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    await typer().type(title, 'x')
    await advance(2000)
    expect(await screen.findByText(/This draft is published\. Duplicate it to edit\./)).toBeInTheDocument()
    expect(screen.getByLabelText('Draft title')).toBeDisabled()
    await advance(4000)
    expect(draftsApi.update).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/changed in another app/)).not.toBeInTheDocument()
    const { set } = await import('idb-keyval')
    expect(set.mock.calls.filter(([key, value]) => key === 'draft-d1' && (value.title === 'Draft onex' || value.is_published))).toEqual([])
    expect(set.mock.calls.filter(([key]) => key.endsWith('-mine'))).toEqual([])
  })

  it('#909: other failed checks stay quiet and retry', async () => {
    draftsApi.check.mockRejectedValueOnce(Object.assign(new Error('Server error'), { status: 500 }))
    renderEditor()
    await screen.findByLabelText('Draft title')

    await advance(4000)
    expect(screen.queryByText(/You are signed out/)).not.toBeInTheDocument()
    await advance(4000)
    expect(draftsApi.check).toHaveBeenCalledTimes(2)
  })

  it('stops while the page is hidden and checks at once when it is visible again', async () => {
    renderEditor()
    await screen.findByLabelText('Draft title')

    setVisibility('hidden')
    await advance(20000)
    expect(draftsApi.check).not.toHaveBeenCalled()

    setVisibility('visible')
    await advance(0)
    expect(draftsApi.check).toHaveBeenCalledTimes(1)
  })

  it('#400: a newer version in the other format (locked meanwhile) reloads the editor instead of showing ciphertext', async () => {
    const sealed = { v: 1, epk: 'e', n: 'n', c: 'c' }
    draftsApi.check.mockResolvedValueOnce({ changed: true, draft: { ...DRAFT, version: 5, locked: true, title: sealed, posts: [{ id: 'p1', sealed, xlen: 5, images: [] }] } })
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    expect(draftsApi.get).toHaveBeenCalledTimes(1)
    await advance(4000)
    await waitFor(() => expect(draftsApi.get).toHaveBeenCalledTimes(2))
    expect(title.value).not.toBe('[object Object]')
  })

  it('shows a newer version without a reload and checks again from that version', async () => {
    draftsApi.check.mockResolvedValueOnce({
      changed: true,
      draft: { ...DRAFT, version: 4, title: 'Changed by an AI app', posts: [{ id: 'p1', text: 'changed', images: [] }] }
    })
    renderEditor()
    const title = await screen.findByLabelText('Draft title')

    await advance(4000)
    expect(title).toHaveValue('Changed by an AI app')
    expect(screen.getByText('Updated just now')).toBeInTheDocument()

    await advance(4000)
    expect(draftsApi.check).toHaveBeenLastCalledWith('d1', 4)
  })

  it('does not check while a save is in flight', async () => {
    draftsApi.update.mockImplementation(() => new Promise(() => {}))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')

    await typer().type(title, '!')
    await advance(1000) // the 1 s debounce starts a save that never ends
    draftsApi.check.mockClear()
    await advance(12000)
    expect(draftsApi.check).not.toHaveBeenCalled()
  })

  it('does not check while there are unsaved edits', async () => {
    draftsApi.update.mockRejectedValue(Object.assign(new Error('server down'), { status: 500 }))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')

    await typer().type(title, '!')
    await advance(1000)
    draftsApi.check.mockClear()
    await advance(12000)
    expect(draftsApi.check).not.toHaveBeenCalled()
  })

  it('checks every 15 s after two minutes with no change and no input', async () => {
    renderEditor()
    await screen.findByLabelText('Draft title')

    await advance(2 * 60 * 1000 + 1000)
    draftsApi.check.mockClear()
    await advance(60000)
    expect(draftsApi.check.mock.calls.length).toBeGreaterThanOrEqual(3)
    expect(draftsApi.check.mock.calls.length).toBeLessThanOrEqual(5)
  })

  it('drops a check answer that arrives after a save moved the version on', async () => {
    let answer
    draftsApi.check.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')

    await advance(4000) // a check for version 3 is now in flight
    await typer().type(title, '!')
    await advance(1000) // my save lands: the server is at version 4
    await act(async () => {
      answer({ changed: true, draft: { ...DRAFT, version: 5, title: 'Changed by an AI app' } })
    })
    expect(title).toHaveValue('Draft one!')
  })

  it('drops a check answer that arrives while I am typing', async () => {
    let answer
    draftsApi.check.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
    draftsApi.update.mockImplementation(() => new Promise(() => {})) // my edit stays unsaved
    renderEditor()
    const title = await screen.findByLabelText('Draft title')

    await advance(4000) // a check for version 3 is in flight
    await typer().type(title, '!')
    await act(async () => {
      answer({ changed: true, draft: { ...DRAFT, version: 4, title: 'Changed by an AI app' } })
    })
    expect(title).toHaveValue('Draft one!')
  })

  it('does not check while an image upload is pending, and checks again after it', async () => {
    renderEditor()
    await screen.findByLabelText('Draft title')

    beginUpload() // an upload that started with this draft is still running
    await advance(12000)
    expect(draftsApi.check).not.toHaveBeenCalled()

    endUpload()
    await advance(4000)
    expect(draftsApi.check).toHaveBeenCalledTimes(1)
  })

  it('publishes the draft as it is after the confirmation, not the copy from before it', async () => {
    draftsApi.check.mockResolvedValueOnce({
      changed: true,
      draft: { ...DRAFT, version: 4, title: 'Changed by an AI app' }
    })
    draftsApi.publish.mockResolvedValue({})
    renderEditor()
    await screen.findByLabelText('Draft title')

    await typer().click(screen.getByRole('button', { name: 'Publish' }))
    const dialog = await screen.findByRole('dialog')
    await advance(4000) // another app changes the draft while the confirmation is open
    expect(screen.getByLabelText('Draft title')).toHaveValue('Changed by an AI app')

    await typer().click(within(dialog).getByRole('button', { name: 'Publish' }))
    await advance(1000)
    const lastSave = draftsApi.update.mock.calls.at(-1)
    expect(lastSave[1].title).toBe('Changed by an AI app')
    expect(lastSave[2]).toBe(4)
  })

  it('pauses after ten minutes, and Resume (or any input) starts checks again', async () => {
    renderEditor()
    await screen.findByLabelText('Draft title')

    await advance(10 * 60 * 1000 + 5000)
    expect(screen.getByText('Live updates paused')).toBeInTheDocument()
    draftsApi.check.mockClear()
    await advance(60000)
    expect(draftsApi.check).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await advance(4000)
    expect(draftsApi.check).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Live updates paused')).not.toBeInTheDocument()
  })
})

describe('DraftEditor when the load fails (#917)', () => {
  beforeEach(async () => {
    await idbClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('opens this browser\'s copy with a banner when the load fails for another reason', async () => {
    const { set } = await import('idb-keyval')
    await set('draft-d1', { ...DRAFT, title: 'Cached title' })
    draftsApi.get.mockRejectedValue(Object.assign(new Error('Network down'), { status: 503 }))
    draftsApi.check.mockResolvedValue(UNCHANGED)
    renderEditor()
    expect(await screen.findByDisplayValue('Cached title')).toBeTruthy()
    expect(screen.getByText(/this browser.s copy/)).toBeTruthy()
  })

  it('still deletes the copy and shows the error on 404', async () => {
    const { set, get } = await import('idb-keyval')
    await set('draft-d1', { ...DRAFT, title: 'Cached title' })
    draftsApi.get.mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }))
    renderEditor()
    expect(await screen.findByText('Draft not found')).toBeTruthy()
    expect(screen.queryByDisplayValue('Cached title')).toBeNull()
    expect(await get('draft-d1')).toBeUndefined()
  })

  it('deletes the copy and shows the sign-in screen on 401', async () => {
    const { set, get } = await import('idb-keyval')
    await set('draft-d1', { ...DRAFT, title: 'Cached title' })
    draftsApi.get.mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }))
    renderEditor()
    expect(await screen.findByText('Sign in to open this draft')).toBeTruthy()
    expect(screen.queryByDisplayValue('Cached title')).toBeNull()
    expect(await get('draft-d1')).toBeUndefined()
  })

  it('ignores a copy with no version, so no save goes out without If-Match', async () => {
    const { set } = await import('idb-keyval')
    await set('draft-d1', { id: 'd1', title: 'Cached title', posts: [] })
    draftsApi.get.mockRejectedValue(Object.assign(new Error('down'), { status: 503 }))
    renderEditor()
    expect(await screen.findByText('Error')).toBeTruthy()
    expect(screen.queryByDisplayValue('Cached title')).toBeNull()
  })

  it('saves from the copy with the copy\'s version as If-Match', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { set } = await import('idb-keyval')
    await set('draft-d1', { ...DRAFT, title: 'Cached title' })
    draftsApi.get.mockRejectedValue(Object.assign(new Error('down'), { status: 503 }))
    draftsApi.check.mockResolvedValue(UNCHANGED)
    draftsApi.update.mockImplementation(async (_id, patch) => ({ ...DRAFT, ...patch, version: 4 }))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    await userEvent.type(title, '!', { advanceTimers: vi.advanceTimersByTime })
    await advance(1000)
    expect(draftsApi.update).toHaveBeenCalled()
    expect(draftsApi.update.mock.calls[0][2]).toBe(3)
    vi.useRealTimers()
  })

  it('after a save, a reload with the server down saves from the copy with the saved version', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    draftsApi.get.mockResolvedValueOnce(structuredClone(DRAFT))
    draftsApi.check.mockResolvedValue(UNCHANGED)
    draftsApi.update.mockImplementation(async (_id, patch) => ({ ...DRAFT, ...patch, version: 4 }))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    await userEvent.type(title, '!', { advanceTimers: vi.advanceTimersByTime })
    await advance(1000)
    expect(draftsApi.update).toHaveBeenCalledTimes(1)
    const { get } = await import('idb-keyval')
    expect((await get('draft-d1')).version).toBe(4)
    // A reload with the server down opens that copy, and its next save sends If-Match 4.
    cleanup()
    draftsApi.get.mockRejectedValue(Object.assign(new Error('down'), { status: 503 }))
    renderEditor()
    const again = await screen.findByLabelText('Draft title')
    await userEvent.type(again, '?', { advanceTimers: vi.advanceTimersByTime })
    await advance(1000)
    expect(draftsApi.update).toHaveBeenCalledTimes(2)
    expect(draftsApi.update.mock.calls[1][2]).toBe(4)
    vi.useRealTimers()
  })
})

describe('DraftEditor cached copy keeps what the user has (#917)', () => {
  beforeEach(async () => {
    await idbClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('shows my text kept from a conflict and does not let a live check replace the copy', async () => {
    const { set } = await import('idb-keyval')
    await set('draft-d1', { ...DRAFT, title: 'Cached title' })
    await set('draft-d1-mine', 'my kept text')
    draftsApi.get.mockRejectedValue(Object.assign(new Error('down'), { status: 503 }))
    draftsApi.update.mockRejectedValue(new Error('down'))
    renderEditor()
    expect(await screen.findByDisplayValue('Cached title')).toBeTruthy()
    expect(await screen.findByDisplayValue('my kept text')).toBeTruthy()
    expect(draftsApi.check).not.toHaveBeenCalled()
  })
})

describe('DraftEditor offline with no session (#917)', () => {
  beforeEach(async () => {
    await idbClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('opens the copy read-only when there is no user, so no edit can be lost', async () => {
    const { set } = await import('idb-keyval')
    await set('draft-d1', { ...DRAFT, title: 'Cached title' })
    draftsApi.get.mockRejectedValue(Object.assign(new Error('down'), { status: 503 }))
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/draft/d1']}>
          <ConfirmProvider>
            <Routes>
              <Route path="/draft/:id" element={<DraftEditor user={null} />} />
            </Routes>
          </ConfirmProvider>
        </MemoryRouter>
      </ToastProvider>
    )
    const title = await screen.findByLabelText('Draft title')
    expect(title.disabled).toBe(true)
    expect(screen.getByText(/not signed in/)).toBeTruthy()
  })
})
