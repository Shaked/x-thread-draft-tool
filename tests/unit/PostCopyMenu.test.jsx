import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PostCopyMenu from '../../src/components/PostCopyMenu.jsx'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { LockedDraftContext } from '../../src/utils/lockedDrafts.js'

const renderMenu = (post) => render(<ToastProvider><PostCopyMenu post={post} index={1} /></ToastProvider>)
const open = (user) => user.click(screen.getByRole('button', { name: 'Copy post 2' }))

describe('PostCopyMenu', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it('lists Copy all, text, link and each image for a full post', async () => {
    const user = userEvent.setup()
    renderMenu({ text: 'Hi', embeddedTweet: 'https://x.com/a/status/1', images: ['/a.png', '/b.png'] })
    await open(user)
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Copy all', 'Copy text', 'Copy link', 'Copy image 1', 'Copy image 2'])
  })

  it('offers no image item in a locked draft (#398 part 1: its images are sealed files)', async () => {
    const user = userEvent.setup()
    render(<ToastProvider><LockedDraftContext.Provider value><PostCopyMenu post={{ text: 'Hi', embeddedTweet: 'https://x.com/a/status/1', images: ['/a.sealed'] }} index={1} /></LockedDraftContext.Provider></ToastProvider>)
    await open(user)
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Copy all', 'Copy text', 'Copy link'])
  })

  it('copies a text-only post at once, with no menu, and says so on the button', async () => {
    const writeText = vi.fn().mockResolvedValue()
    const user = userEvent.setup()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    renderMenu({ text: 'Hi' })
    await open(user)
    expect(writeText).toHaveBeenCalledWith('Hi')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
    expect(screen.getByText('Copied text')).toHaveAttribute('role', 'status')
  })

  it('stays open after a copy, marks the copied item, and copies the next part from the same menu', async () => {
    const writeText = vi.fn().mockResolvedValue()
    const user = userEvent.setup()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    renderMenu({ text: 'Hi', embeddedTweet: 'https://x.com/a/status/1' })
    await open(user)
    await user.click(screen.getByRole('menuitem', { name: 'Copy text' }))
    expect(writeText).toHaveBeenLastCalledWith('Hi')
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Copy all', 'Copied text', 'Copy link'])
    await user.click(screen.getByRole('menuitem', { name: 'Copy link' }))
    expect(writeText).toHaveBeenLastCalledWith('https://x.com/a/status/1')
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Copy all', 'Copy text', 'Copied link'])
  })

  it('closes and shows why when a copy fails, and the message goes when the menu opens again', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no access')) } })
    renderMenu({ text: 'Hi', embeddedTweet: 'https://x.com/a/status/1' })
    await open(user)
    await user.click(screen.getByRole('menuitem', { name: 'Copy text' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy: no access')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    await open(user)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('is disabled for an empty post', () => {
    renderMenu({ text: '' })
    expect(screen.getByRole('button', { name: 'Copy post 2' })).toBeDisabled()
  })
})
