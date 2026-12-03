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
    render(<ToastProvider><LockedDraftContext.Provider value><PostCopyMenu post={{ text: 'Hi', images: ['/a.sealed'] }} index={1} /></LockedDraftContext.Provider></ToastProvider>)
    await open(user)
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Copy all', 'Copy text'])
  })

  it('lists only Copy all and Copy text for a text-only post', async () => {
    const user = userEvent.setup()
    renderMenu({ text: 'Hi' })
    await open(user)
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Copy all', 'Copy text'])
  })

  it('Copy text writes only the text', async () => {
    const writeText = vi.fn().mockResolvedValue()
    const user = userEvent.setup()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    renderMenu({ text: 'Hi', embeddedTweet: 'https://x.com/a/status/1' })
    await open(user)
    await user.click(screen.getByRole('menuitem', { name: 'Copy text' }))
    expect(writeText).toHaveBeenCalledWith('Hi')
  })

  it('is disabled for an empty post', () => {
    renderMenu({ text: '' })
    expect(screen.getByRole('button', { name: 'Copy post 2' })).toBeDisabled()
  })
})
