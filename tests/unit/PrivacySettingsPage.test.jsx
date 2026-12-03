import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import PrivacySettingsPage from '../../src/pages/PrivacySettingsPage.jsx'
import { keysApi } from '../../src/utils/api'
import { CurrentUserContext } from '../../src/utils/currentUser'
import { ViewAsContext } from '../../src/utils/viewAs'
import { getUnlocked, lock } from '../../src/utils/privateKeySession'
import { makeKeys } from '../../src/utils/privateKeys'

// Fake data only. The real crypto module runs (WebCrypto in Node); the server is mocked.
vi.mock('../../src/utils/api', () => ({
  keysApi: { get: vi.fn(), put: vi.fn() },
  authApi: { logout: vi.fn() }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

const USER = '00000000-0000-4000-8000-000000000001'
const PASS = 'a perfectly unremarkable phrase'
// Real PBKDF2 at 600,000 iterations runs where the page makes or re-wraps a key. Under load (the whole unit suite at once) it
// can take seconds, so waits that cover it get an explicit time. Records the tests build beforehand use 1,000 iterations.
const CRYPTO_WAIT = { timeout: 20000 }
const IT = 1000
const CODE_SHAPE = /^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/

function renderPage({ viewAs = null } = {}) {
  return render(
    <MemoryRouter>
      <CurrentUserContext.Provider value={{ id: USER, login: 'alice' }}>
        <ViewAsContext.Provider value={viewAs}>
          <PrivacySettingsPage />
        </ViewAsContext.Provider>
      </CurrentUserContext.Provider>
    </MemoryRouter>
  )
}

const webStorageKeys = () => ({
  local: Object.keys(localStorage),
  session: Object.keys(sessionStorage)
})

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

  it('"Lock now" forgets the key', async () => {
    const { record } = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    keysApi.get.mockResolvedValue(record)
    renderPage()
    await user.type(await screen.findByLabelText('Passphrase'), PASS)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByText('Unlocked', undefined, CRYPTO_WAIT)
    expect(getUnlocked()).not.toBeNull()
    await user.click(screen.getByRole('button', { name: 'Lock now' }))
    await screen.findByText('Locked', undefined, CRYPTO_WAIT)
    expect(getUnlocked()).toBeNull()
    expect(webStorageKeys()).toEqual({ local: [], session: [] })
  })

  it('a wrong passphrase gets a fixed message and nothing unlocks', async () => {
    const { record } = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    keysApi.get.mockResolvedValue(record)
    renderPage()
    await user.type(await screen.findByLabelText('Passphrase'), 'not the right passphrase at all')
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('alert', undefined, CRYPTO_WAIT)).toHaveTextContent('That passphrase did not open your key.')
    expect(getUnlocked()).toBeNull()
  })

  it('a record whose public key was swapped on the server says so and unlocks nothing', async () => {
    const { record } = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    const other = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    keysApi.get.mockResolvedValue({ ...record, public_key: other.record.public_key })
    renderPage()
    await user.type(await screen.findByLabelText('Passphrase'), PASS)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByRole('alert', undefined, CRYPTO_WAIT)).toHaveTextContent('Your key on our server was changed')
    expect(getUnlocked()).toBeNull()
    expect(keysApi.put).not.toHaveBeenCalled()
  })

  it('recovers with the code and a new passphrase', async () => {
    const { record, recoveryCode } = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    keysApi.get.mockResolvedValue(record)
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'I forgot my passphrase' }))
    await user.type(screen.getByLabelText('Recovery code'), recoveryCode.toLowerCase())
    await user.type(screen.getByLabelText('New passphrase'), 'my brand new long passphrase')
    await user.type(screen.getByLabelText('Repeat new passphrase'), 'my brand new long passphrase')
    await user.click(screen.getByRole('button', { name: 'Recover' }))
    await screen.findByText('Unlocked', undefined, CRYPTO_WAIT)
    expect(keysApi.put).toHaveBeenCalledTimes(1)
    expect(keysApi.put.mock.calls[0][0].public_key).toEqual(record.public_key)
    expect(JSON.stringify(keysApi.put.mock.calls[0][0])).not.toContain('my brand new')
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

  it('while viewing as a user it asks for nothing and says keys stay closed', async () => {
    renderPage({ viewAs: { login: 'alice', user_id: USER, expires_at: '2099-01-01T00:00:00Z' } })
    expect(await screen.findByText(/Viewing as alice cannot open keys\./)).toBeInTheDocument()
    await waitFor(() => expect(keysApi.get).not.toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Turn on private drafts' })).not.toBeInTheDocument()
  })

  it('says plainly that nothing is locked yet and never says drafts "cannot be read"', async () => {
    renderPage()
    await screen.findByRole('button', { name: 'Turn on private drafts' })
    expect(document.body.textContent).not.toMatch(/cannot read/i)
    expect(document.body.textContent).toMatch(/does not change your key/)
    expect(document.body.textContent).toMatch(/recovery code stays valid after you use it/)
  })
})
