import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { ToastProvider } from '../../src/ui/Toast.jsx'
import ExportOptions from '../../src/components/ExportOptions.jsx'
import { exportAsNumberedText } from '../../src/utils/exportFormats.js'

const blobText = async (value) => { const blob = await value; return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob) }) }

const posts = [
  { id: 'p1', text: 'First post', images: [], embeddedTweet: null },
  { id: 'p2', text: 'Second post', images: [], embeddedTweet: null }
]

function renderExport(list) {
  return render(
    <ToastProvider>
      <ExportOptions draft={{ title: 'T', posts: list }} />
    </ToastProvider>
  )
}

// Called after userEvent.setup(), which installs its own clipboard, so this one is the one used.
function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText, readText: vi.fn().mockResolvedValue('') }
  })
  return writeText
}

describe('ExportOptions', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps the menu closed until Export is clicked, then shows the seven actions', async () => {
    const user = userEvent.setup()
    renderExport(posts)
    expect(screen.queryByRole('menuitem', { name: 'Copy all text' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Export' }))

    for (const label of ['Copy all posts', 'Copy all text', 'Copy with numbers', 'Copy all links', 'Copy all image addresses', 'Download Markdown', 'Download JSON']) {
      expect(screen.getByRole('menuitem', { name: label })).toBeInTheDocument()
    }
  })

  it('copies the numbered thread, alerts, and closes the menu', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    renderExport(posts)

    await user.click(screen.getByRole('button', { name: 'Export' }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy with numbers' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(exportAsNumberedText(posts)))
    expect(await screen.findByRole('status')).toHaveTextContent('Thread copied with numbers!')
    expect(screen.queryByRole('menuitem', { name: 'Copy with numbers' })).not.toBeInTheDocument()
  })

  it('closes the menu on Escape', async () => {
    const user = userEvent.setup()
    renderExport(posts)
    const exportButton = screen.getByRole('button', { name: 'Export' })

    await user.click(exportButton)
    expect(exportButton).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('menuitem', { name: 'Copy all text' })).not.toBeInTheDocument()
    expect(exportButton).toHaveAttribute('aria-expanded', 'false')
  })

  it('is disabled when the thread has no posts', () => {
    renderExport([])
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled()
  })

  it('Copy all posts writes one clipboard item with both types, and toasts the count', async () => {
    const user = userEvent.setup()
    const write = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(), write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    renderExport([...posts, { id: 'p3', text: '', images: [], embeddedTweet: null }])

    await user.click(screen.getByRole('button', { name: 'Export' }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy all posts' }))

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    const data = write.mock.calls[0][0][0].data
    expect(Object.keys(data).sort()).toEqual(['text/html', 'text/plain'])
    expect(await blobText(data['text/plain'])).toBe('1/2\nFirst post\n\n---\n\n2/2\nSecond post')
    expect(await screen.findByRole('status')).toHaveTextContent('Copied 2 posts')
  })

  it('Copy all links writes one link per line through copyText', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    renderExport([{ id: 'a', text: 'x', images: [], embeddedTweet: 'https://x.com/a/status/1' }, { id: 'b', text: 'y', images: [], embeddedTweet: 'https://x.com/a/status/2' }])

    await user.click(screen.getByRole('button', { name: 'Export' }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy all links' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://x.com/a/status/1\nhttps://x.com/a/status/2'))
  })

  it('Copy all posts calls clipboard.write at once, with no await before it (Safari)', () => {
    const write = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(), write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    renderExport(posts)

    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy all posts' }))

    expect(write).toHaveBeenCalledTimes(1)
  })

  it('says Copied 1 post in the singular', async () => {
    const user = userEvent.setup()
    const write = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(), write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    renderExport([posts[0]])

    await user.click(screen.getByRole('button', { name: 'Export' }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy all posts' }))

    expect(await screen.findByRole('status')).toHaveTextContent(/^Copied 1 post$/)
  })
})
