import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { keysApi } from '../../src/utils/api'
import { getUnlocked, lock } from '../../src/utils/privateKeySession'
import { makeKeys } from '../../src/utils/privateKeys'
import { CODE_SHAPE, CRYPTO_WAIT, IT, PASS, USER, pageStateStrings, renderPage, webStorageKeys } from './helpers/privacySettingsPage.jsx'

vi.mock('../../src/utils/api', () => ({
  keysApi: { get: vi.fn(), put: vi.fn(), challenge: vi.fn() },
  authApi: { logout: vi.fn() },
  encryptionApi: { stats: vi.fn().mockResolvedValue({ mode: 'shadow', tables: {}, total: { rows: 0, plain: 0, current: 0, older: 0, with_backup: 0, restored_backup: 0, locked_with_backup: 0 } }) }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

describe('PrivacySettingsPage', { timeout: 40000 }, () => {
  let user
  // The module's test-only floor (not exported) lets the records built here use 1,000 iterations.
  beforeAll(() => { globalThis.__XT_TEST_MIN_ITERATIONS__ = IT })
  afterAll(() => { delete globalThis.__XT_TEST_MIN_ITERATIONS__ })
  beforeEach(() => {
    vi.clearAllMocks()
    lock()
    localStorage.clear()
    sessionStorage.clear()
    user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true })
    keysApi.get.mockResolvedValue(null)
    keysApi.put.mockImplementation(async (record) => record)
  })
  afterEach(() => {
    cleanup()
    lock()
  })

  it('shows the recovery code once; Continue stays disabled until "I saved it" is ticked; the server gets the record only then', async () => {
    const before = webStorageKeys()
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    renderPage()
    // The description shows while the key is still loading: wait for the form itself.
    const turnOn = await screen.findByRole('button', { name: 'Turn on private drafts' })
    expect(screen.getByText(/Turning this on locks nothing yet/)).toBeInTheDocument()
    expect(screen.getByText(/If you lose both your passphrase and your recovery code, nobody can open your private drafts, not even us\./)).toBeInTheDocument()

    await user.click(turnOn)
    const codeElement = await screen.findByText(CODE_SHAPE, undefined, CRYPTO_WAIT)
    const code = codeElement.textContent
    const cont = screen.getByRole('button', { name: 'Continue' })
    expect(cont).toHaveAttribute('aria-disabled', 'true')
    expect(cont).toBeDisabled()
    expect(keysApi.put).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Copy recovery code' }))
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(code)

    await user.click(screen.getByLabelText('I saved it'))
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await screen.findByText('Unlocked', undefined, CRYPTO_WAIT)
    expect(keysApi.put).toHaveBeenCalledTimes(1)
    const sent = JSON.stringify(keysApi.put.mock.calls[0][0])
    expect(sent).not.toContain(code)
    expect(sent).not.toContain(code.replaceAll('-', ''))
    // The code is gone from the page once the step is done.
    expect(screen.queryByText(code)).not.toBeInTheDocument()
    expect(getUnlocked().privateKey.extractable).toBe(false)
    // No web storage, at any point.
    expect(setItem).not.toHaveBeenCalled()
    expect(webStorageKeys()).toEqual(before)
  })

  it('after a 409 on Continue, "Start over" drops the new key and loads the one the server has', async () => {
    const { record } = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    keysApi.put.mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }))
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Turn on private drafts' }))
    await screen.findByText(CODE_SHAPE, undefined, CRYPTO_WAIT)
    await user.click(screen.getByLabelText('I saved it'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('alert', undefined, CRYPTO_WAIT)).toHaveTextContent('A different key already exists for your account.')
    keysApi.get.mockResolvedValue(record)
    await user.click(screen.getByRole('button', { name: 'Start over' }))
    expect(await screen.findByRole('button', { name: 'Unlock' }, CRYPTO_WAIT)).toBeInTheDocument()
    expect(screen.queryByText(CODE_SHAPE)).not.toBeInTheDocument()
    expect(getUnlocked()).toBeNull()
  })

  it('#787: the suggested passphrase is cleared from component state once private drafts are on', async () => {
    const { container } = renderPage()
    await screen.findByRole('button', { name: 'Turn on private drafts' })
    const suggested = container.querySelector('.ui-codeblock__code').textContent
    expect(suggested.split(' ')).toHaveLength(6)
    expect(pageStateStrings(container)).toContain(suggested) // the check below can see it while it is in state
    await user.click(screen.getByRole('button', { name: 'Turn on private drafts' }))
    await screen.findByText(CODE_SHAPE, undefined, CRYPTO_WAIT)
    await user.click(screen.getByLabelText('I saved it'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByText('Unlocked', undefined, CRYPTO_WAIT)
    await waitFor(() => expect(pageStateStrings(container).some((s) => s.includes(suggested))).toBe(false))
  })

  it('#787: a typed passphrase is cleared from component state once private drafts are on', async () => {
    const { container } = renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Type my own' }))
    await user.type(screen.getByLabelText('Passphrase'), PASS)
    await user.type(screen.getByLabelText('Repeat passphrase'), PASS)
    expect(pageStateStrings(container)).toContain(PASS)
    await user.click(screen.getByRole('button', { name: 'Turn on private drafts' }))
    await screen.findByText(CODE_SHAPE, undefined, CRYPTO_WAIT)
    await user.click(screen.getByLabelText('I saved it'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByText('Unlocked', undefined, CRYPTO_WAIT)
    await waitFor(() => expect(pageStateStrings(container).some((s) => s.includes(PASS))).toBe(false))
  })

  it('#787: after a 409, "Start over" does not keep the dropped key\'s suggested passphrase in component state', async () => {
    const { record } = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    keysApi.put.mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }))
    const { container } = renderPage()
    await screen.findByRole('button', { name: 'Turn on private drafts' })
    const suggested = container.querySelector('.ui-codeblock__code').textContent
    await user.click(screen.getByRole('button', { name: 'Turn on private drafts' }))
    await screen.findByText(CODE_SHAPE, undefined, CRYPTO_WAIT)
    await user.click(screen.getByLabelText('I saved it'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('alert', undefined, CRYPTO_WAIT)
    keysApi.get.mockResolvedValue(record)
    await user.click(screen.getByRole('button', { name: 'Start over' }))
    await screen.findByRole('button', { name: 'Unlock' }, CRYPTO_WAIT)
    await waitFor(() => expect(pageStateStrings(container).some((s) => s.includes(suggested))).toBe(false))
  })

  it('refuses a weak or mismatched new passphrase before anything is saved', async () => {
    renderPage()
    await user.click(await screen.findByRole('radio', { name: 'Type my own' }))
    await user.type(screen.getByLabelText('Passphrase'), 'short')
    await user.type(screen.getByLabelText('Repeat passphrase'), 'short')
    await user.click(screen.getByRole('button', { name: 'Turn on private drafts' }))
    expect(await screen.findByRole('alert', undefined, CRYPTO_WAIT)).toHaveTextContent('Use at least 16 characters.')
    expect(keysApi.put).not.toHaveBeenCalled()
  })
})
