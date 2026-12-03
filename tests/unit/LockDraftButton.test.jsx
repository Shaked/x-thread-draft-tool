import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import LockDraftButton, { LOCK_SWAP_TEXT } from '../../src/components/LockDraftButton.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { swapDraft } from '../../src/utils/lockDraft'
import { getUnlocked } from '../../src/utils/privateKeySession'
import { uploadsPending } from '../../src/utils/pendingUploads'

// #400: the editor's "Lock this draft" / "Unlock this draft" control: the confirm texts, the swap call, the reload and the
// plain-words results in English and Hebrew. The swap itself is tested against the server in tests/api/lock-draft.test.js.
vi.mock('../../src/utils/lockDraft', () => ({ swapDraft: vi.fn() }))
vi.mock('../../src/utils/privateKeySession', () => ({ getUnlocked: vi.fn() }))
vi.mock('../../src/utils/pendingUploads', () => ({ uploadsPending: vi.fn(() => false) }))

const KEY = { publicJwk: { kty: 'EC' }, privateKey: {} }

function renderButton(props = {}) {
  const flush = props.flush ?? vi.fn().mockResolvedValue(true)
  const onSwapped = props.onSwapped ?? vi.fn().mockResolvedValue(undefined)
  render(
    <MemoryRouter>
      <ToastProvider>
        <ConfirmProvider>
          <LockDraftButton draftId="d1" locked={false} {...props} flush={flush} onSwapped={onSwapped} />
        </ConfirmProvider>
      </ToastProvider>
    </MemoryRouter>
  )
  return { flush, onSwapped }
}

describe('LockDraftButton', () => {
  let user
  beforeEach(() => {
    vi.clearAllMocks()
    getUnlocked.mockReturnValue(KEY)
    swapDraft.mockResolvedValue({ id: 'd1', locked: true })
    user = userEvent.setup()
  })
  afterEach(cleanup)

  it('locks after the confirm with the issue\'s sentence: saves first, swaps with the key, reloads, says so', async () => {
    const { flush, onSwapped } = renderButton()
    await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
    const dialog = await screen.findByRole('dialog', { name: 'Lock this draft?' })
    expect(dialog).toHaveTextContent('Older copies of this draft may stay in our database provider\'s backups for up to 30 days.')
    expect(dialog).toHaveTextContent('A test copy of our database')
    await user.click(screen.getByRole('button', { name: 'Lock' }))
    await waitFor(() => expect(onSwapped).toHaveBeenCalled())
    expect(flush).toHaveBeenCalled()
    expect(swapDraft).toHaveBeenCalledWith('d1', true, KEY)
    expect(await screen.findByText('Draft locked.')).toBeInTheDocument()
  })

  it('says some readable image copies may remain when the server reports an incomplete cleanup (English and Hebrew)', async () => {
    swapDraft.mockResolvedValue({ id: 'd1', locked: true, cleanup_incomplete: true })
    renderButton()
    await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
    await user.click(await screen.findByRole('button', { name: 'Lock' }))
    expect(await screen.findByText(/Some readable image copies may remain/)).toBeInTheDocument()
    expect(screen.queryByText('Draft locked.')).toBeNull()
    cleanup()
    renderButton({ lang: 'he' })
    await user.click(screen.getByRole('button', { name: 'נעילת הטיוטה' }))
    await user.click(await screen.findByRole('button', { name: 'נעילה' }))
    expect(await screen.findByText(/ייתכן שנשארו עותקים קריאים/)).toBeInTheDocument()
  })

  it('an incomplete cleanup after an unlock says the draft is unlocked, not locked', async () => {
    swapDraft.mockResolvedValue({ id: 'd1', locked: false, cleanup_incomplete: true })
    renderButton({ locked: true })
    await user.click(screen.getByRole('button', { name: 'Unlock this draft' }))
    await user.click(await screen.findByRole('button', { name: 'Unlock' }))
    expect(await screen.findByText(/Draft unlocked\. Some old image copies may remain/)).toBeInTheDocument()
    expect(screen.queryByText(/Draft locked/)).toBeNull()
  })

  it('an incomplete cleanup after an unlock says the draft is unlocked, in Hebrew too', async () => {
    swapDraft.mockResolvedValue({ id: 'd1', locked: false, cleanup_incomplete: true })
    renderButton({ locked: true, lang: 'he' })
    await user.click(screen.getByRole('button', { name: 'ביטול נעילת הטיוטה' }))
    await user.click(await screen.findByRole('button', { name: 'ביטול נעילה' }))
    expect(await screen.findByText(/נעילת הטיוטה בוטלה\. ייתכן שנשארו עותקים ישנים של תמונות/)).toBeInTheDocument()
    expect(screen.queryByText(/הטיוטה ננעלה/)).toBeNull()
  })

  it('tells the editor it is busy from the confirm until the reload is done', async () => {
    const onBusy = vi.fn()
    const order = []
    const onSwapped = vi.fn(async () => { order.push('reload') })
    onBusy.mockImplementation((value) => order.push(`busy ${value}`))
    renderButton({ onBusy, onSwapped })
    await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
    await user.click(await screen.findByRole('button', { name: 'Lock' }))
    await waitFor(() => expect(order).toEqual(['busy true', 'reload', 'busy false']))
  })

  it('unlocks a locked draft after its own confirm', async () => {
    swapDraft.mockResolvedValue({ id: 'd1', locked: false })
    const { onSwapped } = renderButton({ locked: true })
    await user.click(screen.getByRole('button', { name: 'Unlock this draft' }))
    expect(await screen.findByRole('dialog', { name: 'Unlock this draft?' })).toHaveTextContent('AI apps and the app\'s server will be able to read this draft again.')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await waitFor(() => expect(onSwapped).toHaveBeenCalled())
    expect(swapDraft).toHaveBeenCalledWith('d1', false, KEY)
    expect(await screen.findByText('Draft unlocked.')).toBeInTheDocument()
  })

  it('Cancel changes nothing; no unlocked key asks to turn on or unlock private drafts and asks nothing', async () => {
    renderButton()
    await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(swapDraft).not.toHaveBeenCalled()
    getUnlocked.mockReturnValue(null)
    await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
    expect(await screen.findByText(LOCK_SWAP_TEXT.en.noKey)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(swapDraft).not.toHaveBeenCalled()
  })

  it('unsaved edits stop the swap; a stale, refused or unanswered swap shows plain words, never the server text', async () => {
    const flush = vi.fn().mockResolvedValue(false)
    const { onSwapped } = renderButton({ flush })
    const lockOnce = async () => {
      await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
      await user.click(await screen.findByRole('button', { name: 'Lock' }))
    }
    await lockOnce()
    expect(await screen.findByText(LOCK_SWAP_TEXT.en.notSaved)).toBeInTheDocument()
    expect(swapDraft).not.toHaveBeenCalled()
    flush.mockResolvedValue(true)
    for (const [err, text] of [
      [Object.assign(new Error('server words'), { status: 412 }), LOCK_SWAP_TEXT.en.stale],
      [Object.assign(new Error('server words'), { status: 409 }), LOCK_SWAP_TEXT.en.refused],
    ]) {
      swapDraft.mockRejectedValueOnce(err)
      await lockOnce()
      expect(await screen.findByText(text)).toBeInTheDocument()
    }
    expect(screen.queryByText('server words')).toBeNull()
    expect(onSwapped).not.toHaveBeenCalled()
  })

  it('an image still uploading stops the swap before anything is saved or sent', async () => {
    uploadsPending.mockReturnValue(true)
    const { flush } = renderButton()
    await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
    await user.click(await screen.findByRole('button', { name: 'Lock' }))
    expect(await screen.findByText(LOCK_SWAP_TEXT.en.uploading)).toBeInTheDocument()
    expect(flush).not.toHaveBeenCalled()
    expect(swapDraft).not.toHaveBeenCalled()
    uploadsPending.mockReturnValue(false)
  })

  it('an open conflict says to choose in the banner first, not to try again', async () => {
    renderButton({ flush: vi.fn().mockResolvedValue('conflict') })
    await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
    await user.click(await screen.findByRole('button', { name: 'Lock' }))
    expect(await screen.findByText(LOCK_SWAP_TEXT.en.conflict)).toBeInTheDocument()
    expect(LOCK_SWAP_TEXT.en.conflict).not.toMatch(/try again/i)
    expect(swapDraft).not.toHaveBeenCalled()
  })

  it('no answer from the swap: says so and reloads the editor anyway, so it is never left editable on a locked draft', async () => {
    swapDraft.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'UNCERTAIN' }))
    const { onSwapped } = renderButton()
    await user.click(screen.getByRole('button', { name: 'Lock this draft' }))
    await user.click(await screen.findByRole('button', { name: 'Lock' }))
    expect(await screen.findByText(LOCK_SWAP_TEXT.en.uncertain)).toBeInTheDocument()
    expect(onSwapped).toHaveBeenCalledTimes(1)
  })

  it('speaks Hebrew on a Hebrew page, every text', async () => {
    expect(Object.keys(LOCK_SWAP_TEXT.he).sort()).toEqual(Object.keys(LOCK_SWAP_TEXT.en).sort())
    for (const value of Object.values(LOCK_SWAP_TEXT.he)) expect(value).toMatch(/[֐-׿]/)
    renderButton({ lang: 'he' })
    await user.click(screen.getByRole('button', { name: LOCK_SWAP_TEXT.he.lock }))
    expect(await screen.findByRole('dialog', { name: LOCK_SWAP_TEXT.he.lockTitle })).toHaveTextContent('30 יום')
  })

  it('is not shown while viewing as someone', () => {
    renderButton({ off: true })
    expect(screen.queryByRole('button', { name: 'Lock this draft' })).toBeNull()
  })
})
