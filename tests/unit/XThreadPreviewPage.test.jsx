import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom'
import XThreadPreviewPage from '../../src/pages/XThreadPreviewPage.jsx'

afterEach(() => vi.restoreAllMocks())

describe('XThreadPreviewPage', () => {
  it('shows the share HTML in a sandboxed iframe and never calls document.write', async () => {
    const write = vi.spyOn(document, 'write')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<p>hello</p>', { status: 200 })))
    render(
      <MemoryRouter initialEntries={['/x-thread-preview/tok']}>
        <Routes><Route path="/x-thread-preview/:token" element={<XThreadPreviewPage />} /></Routes>
      </MemoryRouter>
    )
    const frame = await screen.findByTitle('Thread preview')
    const sandbox = frame.getAttribute('sandbox')
    expect(sandbox).not.toBeNull()
    expect(sandbox).not.toContain('allow-same-origin')
    expect(sandbox).not.toContain('allow-scripts')
    expect(frame.getAttribute('srcdoc')).toBe('<p>hello</p>')
    expect(write).not.toHaveBeenCalled()
  })
})

// #397: the share link of a locked draft ends in #k=<key>. The page decrypts the snapshot in the browser; the key is never sent.
describe('XThreadPreviewPage with a locked draft link', () => {
  const renderAt = (hash) => {
    window.history.replaceState(null, '', `/x-thread-preview/tok${hash}`)
    return render(
      <MemoryRouter initialEntries={['/x-thread-preview/tok']}>
        <Routes><Route path="/x-thread-preview/:token" element={<XThreadPreviewPage />} /></Routes>
      </MemoryRouter>
    )
  }
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('decrypts with the key after #, shows the thread, and never sends the key', async () => {
    const { encryptSnapshot, newShareKey } = await import('../../src/utils/lockedShare.js')
    const key = newShareKey()
    const snapshot = await encryptSnapshot(key, { title: 'Hidden title', posts: [{ id: 'p1', text: 'hidden words', embeddedTweet: null }] })
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ locked: true, snapshot, author_name: 'Ann', author_handle: 'ann', author_avatar: null, created_at: null }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    renderAt(`#k=${key}`)
    const frame = await screen.findByTitle('Thread preview')
    expect(frame.getAttribute('srcdoc')).toContain('hidden words')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/share/tok?format=sealed')
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(key)
  })

  it('shows an error for a wrong key', async () => {
    const { encryptSnapshot, newShareKey } = await import('../../src/utils/lockedShare.js')
    const snapshot = await encryptSnapshot(newShareKey(), { title: '', posts: [] })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ locked: true, snapshot }), { status: 200 })))
    renderAt(`#k=${newShareKey()}`)
    expect(await screen.findByRole('alert')).toHaveTextContent('does not open the draft')
    expect(screen.getByRole('alert')).toHaveTextContent('המפתח שבקישור הזה לא פותח את הטיוטה')
    expect(screen.queryByTitle('Thread preview')).toBeNull()
  })

  it('shows an error when the link has no key', async () => {
    const fetchMock = vi.fn(async () => new Response('<h1>Private draft</h1><p>This draft is private. Open the link in a browser.</p>', { status: 410 }))
    vi.stubGlobal('fetch', fetchMock)
    renderAt('')
    expect(await screen.findByRole('alert')).toHaveTextContent('missing its key')
    expect(screen.getByRole('alert')).toHaveTextContent('בקישור הזה חסר המפתח')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/share/tok?format=html')
  })

  it('loads again when the full link, with its key, replaces the first try in the same tab', async () => {
    const { encryptSnapshot, newShareKey } = await import('../../src/utils/lockedShare.js')
    const key = newShareKey()
    const snapshot = await encryptSnapshot(key, { title: '', posts: [{ id: 'p1', text: 'second try words', embeddedTweet: null }] })
    const fetchMock = vi.fn(async (url) =>
      String(url).includes('format=sealed')
        ? new Response(JSON.stringify({ locked: true, snapshot }), { status: 200 })
        : new Response('<p>This draft is private. Open the link in a browser.</p>', { status: 410 })
    )
    vi.stubGlobal('fetch', fetchMock)
    renderAt('')
    expect(await screen.findByRole('alert')).toHaveTextContent('missing its key')
    await act(async () => {
      window.history.replaceState(null, '', `/x-thread-preview/tok#k=${key}`)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    const frame = await screen.findByTitle('Thread preview')
    expect(frame.getAttribute('srcdoc')).toContain('second try words')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the view notice in the thread when the server says the owner records views, and not otherwise', async () => {
    const { encryptSnapshot, newShareKey } = await import('../../src/utils/lockedShare.js')
    const key = newShareKey()
    const snapshot = await encryptSnapshot(key, { title: '', posts: [{ id: 'p1', text: 'notice words', embeddedTweet: null }] })
    const answer = (viewNotice) => vi.fn(async () => new Response(JSON.stringify({ locked: true, snapshot, view_notice: viewNotice }), { status: 200 }))
    vi.stubGlobal('fetch', answer(true))
    const first = renderAt(`#k=${key}`)
    expect((await screen.findByTitle('Thread preview')).getAttribute('srcdoc')).toContain('x-view-notices')
    first.unmount()
    vi.stubGlobal('fetch', answer(false))
    renderAt(`#k=${key}`)
    expect((await screen.findByTitle('Thread preview')).getAttribute('srcdoc')).not.toContain('x-view-notices')
  })

  it('one fragment navigation starts one sealed read, even when popstate and hashchange both fire', async () => {
    const { encryptSnapshot, newShareKey } = await import('../../src/utils/lockedShare.js')
    const key = newShareKey()
    const snapshot = await encryptSnapshot(key, { title: '', posts: [{ id: 'p1', text: 'once words', embeddedTweet: null }] })
    const fetchMock = vi.fn(async (url) =>
      String(url).includes('format=sealed')
        ? new Response(JSON.stringify({ locked: true, snapshot }), { status: 200 })
        : new Response('<p>This draft is private.</p>', { status: 410 })
    )
    vi.stubGlobal('fetch', fetchMock)
    renderAt('')
    await screen.findByRole('alert')
    await act(async () => {
      window.history.replaceState(null, '', `/x-thread-preview/tok#k=${key}`)
      window.dispatchEvent(new PopStateEvent('popstate'))
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    await screen.findByTitle('Thread preview')
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('format=sealed'))).toHaveLength(1)
  })

  it('under a BrowserRouter, popstate then hashchange start exactly one sealed read', async () => {
    const { encryptSnapshot, newShareKey } = await import('../../src/utils/lockedShare.js')
    const key = newShareKey()
    const snapshot = await encryptSnapshot(key, { title: '', posts: [{ id: 'p1', text: 'browser router words', embeddedTweet: null }] })
    const fetchMock = vi.fn(async (url) =>
      String(url).includes('format=sealed')
        ? new Response(JSON.stringify({ locked: true, snapshot }), { status: 200 })
        : new Response('<p>This draft is private.</p>', { status: 410 })
    )
    vi.stubGlobal('fetch', fetchMock)
    window.history.replaceState(null, '', '/x-thread-preview/tok')
    render(
      <BrowserRouter>
        <Routes><Route path="/x-thread-preview/:token" element={<XThreadPreviewPage />} /></Routes>
      </BrowserRouter>
    )
    await screen.findByRole('alert')
    await act(async () => {
      window.history.pushState(null, '', `/x-thread-preview/tok#k=${key}`)
      window.dispatchEvent(new PopStateEvent('popstate'))
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect((await screen.findByTitle('Thread preview')).getAttribute('srcdoc')).toContain('browser router words')
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('format=sealed'))).toHaveLength(1)
  })
})

// Style guide, "Logo": a signed-out screen shows the md logo and the app name once, as one link to `/` (#871).
describe('XThreadPreviewPage logo', () => {
  const renderPreview = () =>
    render(
      <MemoryRouter initialEntries={['/x-thread-preview/tok']}>
        <Routes><Route path="/x-thread-preview/:token" element={<XThreadPreviewPage />} /></Routes>
      </MemoryRouter>
    )
  const expectBrandLinkHome = (container) => {
    const link = screen.getByRole('link', { name: 'X Thread Draft Tool' })
    expect(link.getAttribute('href')).toBe('/')
    const logos = container.querySelectorAll('svg.ui-logo')
    expect(logos).toHaveLength(1)
    expect(logos[0].classList.contains('ui-logo--md')).toBe(true)
    expect(logos[0].getAttribute('aria-hidden')).toBe('true')
    expect(link.contains(logos[0])).toBe(true)
  }

  it('shows the logo linking home above the thread', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<p>hello</p>', { status: 200 })))
    const { container } = renderPreview()
    await screen.findByTitle('Thread preview')
    expectBrandLinkHome(container)
  })

  it('shows the logo when the link fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })))
    const { container } = renderPreview()
    await screen.findByRole('alert')
    expectBrandLinkHome(container)
  })
})
