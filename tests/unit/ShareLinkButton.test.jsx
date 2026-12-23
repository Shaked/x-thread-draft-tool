import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import userEvent from '@testing-library/user-event'

const { createShareTokenMock, getDraftMock } = vi.hoisted(() => ({ createShareTokenMock: vi.fn(), getDraftMock: vi.fn() }))

vi.mock('../../src/utils/api', () => ({
  draftsApi: {
    createShareToken: (...args) => createShareTokenMock(...args),
    get: (...args) => getDraftMock(...args)
  }
}))

import ShareLinkButton from '../../src/components/ShareLinkButton.jsx'

const TOKEN = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

// Called after userEvent.setup(), which installs its own clipboard, so this one is the one used.
function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText, readText: vi.fn().mockResolvedValue('') }
  })
  return writeText
}

// Every header action needs the toast provider, as in App.jsx.
function renderWithToast(ui) {
  return render(<ToastProvider>{ui}</ToastProvider>)
}

describe('ShareLinkButton', () => {
  beforeEach(() => {
    createShareTokenMock.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('opens a menu with the four lifetimes, one hour marked as the default', async () => {
    const user = userEvent.setup()
    renderWithToast(<ShareLinkButton draftId="draft-1" />)
    expect(screen.queryByRole('menuitem', { name: /7 days/i })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Share' }))

    for (const label of ['15 minutes', '1 hour (default)', '1 day', '7 days']) {
      expect(screen.getByRole('menuitem', { name: label })).toBeInTheDocument()
    }
  })

  it('closes the menu on Escape and on a click outside it', async () => {
    const user = userEvent.setup()
    renderWithToast(
      <div>
        <ShareLinkButton draftId="draft-1" />
        <p>elsewhere</p>
      </div>
    )
    const share = screen.getByRole('button', { name: 'Share' })

    await user.click(share)
    expect(share).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menuitem', { name: '1 day' })).not.toBeInTheDocument()

    await user.click(share)
    expect(screen.getByRole('menuitem', { name: '1 day' })).toBeInTheDocument()
    await user.click(screen.getByText('elsewhere'))
    expect(screen.queryByRole('menuitem', { name: '1 day' })).not.toBeInTheDocument()
    expect(share).toHaveAttribute('aria-expanded', 'false')
  })

  it('creates a reusable link for the chosen lifetime, copies it, and says when it stops', async () => {
    createShareTokenMock.mockResolvedValue(TOKEN)
    const user = userEvent.setup()
    const writeText = mockClipboard()

    renderWithToast(<ShareLinkButton draftId="draft-1" />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: '7 days' }))

    await waitFor(() => expect(createShareTokenMock).toHaveBeenCalledTimes(1))
    expect(createShareTokenMock).toHaveBeenCalledWith('draft-1', { expires_in: 7 * 24 * 60 * 60, one_time: false })
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/x-thread-preview/${TOKEN}`))
    expect(await screen.findByText('Link copied. It stops working in 7 days.')).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: '7 days' })).not.toBeInTheDocument()
  })

  it('shows an error when the link cannot be created', async () => {
    createShareTokenMock.mockRejectedValue(new Error('rpc broke'))
    const user = userEvent.setup()
    const writeText = mockClipboard()
    renderWithToast(<ShareLinkButton draftId="draft-1" />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: '1 hour (default)' }))

    expect(await screen.findByText(/rpc broke/i)).toBeInTheDocument()
    expect(writeText).not.toHaveBeenCalled()
  })

  it('lists the two one-time links after the lifetimes: six items in all', async () => {
    const user = userEvent.setup()
    renderWithToast(<ShareLinkButton draftId="draft-1" />)
    await user.click(screen.getByRole('button', { name: 'Share' }))

    const items = screen.getAllByRole('menuitem').map((item) => item.textContent)
    expect(items).toEqual(['15 minutes', '1 hour (default)', '1 day', '7 days', 'One-time link for an agent', 'One-time X preview link'])
  })

  it('choosing the agent link creates a one-time token and copies the markdown link', async () => {
    createShareTokenMock.mockResolvedValue(TOKEN)
    const user = userEvent.setup()
    const writeText = mockClipboard()

    renderWithToast(<ShareLinkButton draftId="draft-1" />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: 'One-time link for an agent' }))

    await waitFor(() => expect(createShareTokenMock).toHaveBeenCalledTimes(1))
    expect(createShareTokenMock).toHaveBeenCalledWith('draft-1')
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/api/share/${TOKEN}.md`))
    expect(await screen.findByText(/one-time markdown link copied/i)).toBeInTheDocument()
  })

  it('choosing the X preview link copies the preview link and says it is copied', async () => {
    createShareTokenMock.mockResolvedValue(TOKEN)
    const user = userEvent.setup()
    const writeText = mockClipboard()

    renderWithToast(<ShareLinkButton draftId="draft-1" />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: 'One-time X preview link' }))

    await waitFor(() => expect(createShareTokenMock).toHaveBeenCalledTimes(1))
    expect(createShareTokenMock).toHaveBeenCalledWith('draft-1')
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/x-thread-preview/${TOKEN}`))
    expect(await screen.findByText(/one-time x-thread link copied/i)).toBeInTheDocument()
  })

  it('a one-time link shows an error when no token is returned', async () => {
    createShareTokenMock.mockResolvedValue(null)
    const user = userEvent.setup()
    const writeText = mockClipboard()

    renderWithToast(<ShareLinkButton draftId="draft-1" />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: 'One-time X preview link' }))

    expect(await screen.findByText(/no token returned/i)).toBeInTheDocument()
    expect(writeText).not.toHaveBeenCalled()
  })

  it('a one-time link does not double-fire while the request is in flight', async () => {
    let resolveToken
    createShareTokenMock.mockReturnValue(
      new Promise((resolve) => {
        resolveToken = resolve
      })
    )
    const user = userEvent.setup()
    const writeText = mockClipboard()

    renderWithToast(<ShareLinkButton draftId="draft-1" />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: 'One-time link for an agent' }))
    // While the request is in flight the trigger is busy: a second click does not open the menu.
    await user.click(screen.getByRole('button', { name: 'Share' }))

    expect(createShareTokenMock).toHaveBeenCalledTimes(1)
    resolveToken(TOKEN)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
  })
  it('ignores a second click in the same turn until the first request finishes', async () => {
    const user = userEvent.setup()
    mockClipboard()
    let release
    createShareTokenMock.mockReset().mockImplementation(() => new Promise((resolve) => { release = () => resolve(TOKEN) }))
    renderWithToast(<ShareLinkButton draftId="draft-1" />)

    await user.click(screen.getByRole('button', { name: 'Share' }))
    const item = screen.getByRole('menuitem', { name: '1 day' })
    // Two clicks in one turn: no render between them.
    act(() => { item.click(); item.click() })
    expect(createShareTokenMock).toHaveBeenCalledTimes(1)
    release()
    await waitFor(() => expect(screen.getByText(/Link copied/)).toBeInTheDocument())
  })
})

// #397: a locked draft. The button opens the draft with the unlocked key, encrypts a snapshot with a new share key and uploads only
// the ciphertext; the share key goes into the part of the link after #.
describe('ShareLinkButton for a locked draft', () => {
  const ID = '11111111-2222-4333-8444-555555555555'
  afterEach(async () => {
    const { lock } = await import('../../src/utils/privateKeySession.js')
    lock()
    cleanup()
  })

  async function lockedSetup() {
    const { sealJson, postInfo, titleInfo } = await import('../../src/utils/sealedBox.js')
    const { setUnlocked } = await import('../../src/utils/privateKeySession.js')
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
    const pub = { kty: 'EC', crv: 'P-256', x, y }
    getDraftMock.mockResolvedValue({
      id: ID,
      locked: true,
      title: await sealJson(pub, titleInfo(ID), 'Secret title'),
      posts: [{ id: 'p1', sealed: await sealJson(pub, postInfo(ID, 'p1'), { text: 'secret words', embeddedTweet: null }), xlen: 12, images: [] }]
    })
    return { pair, pub, setUnlocked }
  }

  it('uploads only ciphertext and copies a link with the key after #', async () => {
    const { pair, pub, setUnlocked } = await lockedSetup()
    setUnlocked({ privateKey: pair.privateKey, publicJwk: pub })
    createShareTokenMock.mockReset().mockResolvedValue(TOKEN)
    const user = userEvent.setup()
    const writeText = mockClipboard()
    renderWithToast(<ShareLinkButton draftId={ID} locked />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    expect(screen.queryByRole('menuitem', { name: 'One-time link for an agent' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: '1 day' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const link = writeText.mock.calls[0][0]
    const [, key] = /^(.*)#k=([A-Za-z0-9_-]{43})$/.exec(link)
    expect(link.startsWith(`${window.location.origin}/x-thread-preview/${TOKEN}#k=`)).toBe(true)
    const [id, body] = createShareTokenMock.mock.calls[0]
    expect(id).toBe(ID)
    expect(body).toMatchObject({ expires_in: 24 * 60 * 60, one_time: false })
    expect(JSON.stringify(body)).not.toMatch(/secret words|Secret title/)
    expect(JSON.stringify(createShareTokenMock.mock.calls)).not.toContain(key)
    const { decryptSnapshot } = await import('../../src/utils/lockedShare.js')
    expect(await decryptSnapshot(link.slice(-43), body.snapshot)).toEqual({ title: 'Secret title', posts: [{ id: 'p1', text: 'secret words', embeddedTweet: null }] })
  })

  it('copies a one-time X preview link of a locked draft: only ciphertext goes up, with no lifetime', async () => {
    const { pair, pub, setUnlocked } = await lockedSetup()
    setUnlocked({ privateKey: pair.privateKey, publicJwk: pub })
    createShareTokenMock.mockReset().mockResolvedValue(TOKEN)
    const user = userEvent.setup()
    const writeText = mockClipboard()
    renderWithToast(<ShareLinkButton draftId={ID} locked />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: 'One-time X preview link' }))

    expect(await screen.findByText(/one-time x-thread link copied/i)).toBeInTheDocument()
    const link = writeText.mock.calls[0][0]
    expect(link).toMatch(/#k=[A-Za-z0-9_-]{43}$/)
    expect(link.startsWith(`${window.location.origin}/x-thread-preview/${TOKEN}#k=`)).toBe(true)
    const [id, body] = createShareTokenMock.mock.calls[0]
    expect(id).toBe(ID)
    expect(Object.keys(body)).toEqual(['snapshot'])
    expect(JSON.stringify(body)).not.toMatch(/secret words|Secret title/)
  })

  it('asks to unlock the key first when it is locked, and uploads nothing', async () => {
    await lockedSetup()
    createShareTokenMock.mockReset()
    const user = userEvent.setup()
    const writeText = mockClipboard()
    renderWithToast(<ShareLinkButton draftId={ID} locked />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: '1 hour (default)' }))
    expect(await screen.findByText(/unlock your private drafts key first/i)).toBeInTheDocument()
    expect(createShareTokenMock).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
  })

  it('uses the draft the editor shows now (unsaved edits included) and does not read the saved one', async () => {
    getDraftMock.mockReset()
    createShareTokenMock.mockReset().mockResolvedValue(TOKEN)
    const user = userEvent.setup()
    const writeText = mockClipboard()
    const open = { id: ID, title: 'Typed title', posts: [{ id: 'p1', text: 'typed a second ago', embeddedTweet: null, images: [] }] }
    renderWithToast(<ShareLinkButton draftId={ID} locked draft={open} />)
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await user.click(screen.getByRole('menuitem', { name: '1 hour (default)' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(getDraftMock).not.toHaveBeenCalled()
    const [, body] = createShareTokenMock.mock.calls[0]
    const { decryptSnapshot } = await import('../../src/utils/lockedShare.js')
    expect(await decryptSnapshot(writeText.mock.calls[0][0].slice(-43), body.snapshot)).toEqual({ title: 'Typed title', posts: [{ id: 'p1', text: 'typed a second ago', embeddedTweet: null }] })
  })

})
