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
import { proofInfo, sealJson } from '../../src/utils/sealedBox'

// Fake data only. The real crypto module runs (WebCrypto in Node); the server is mocked.
vi.mock('../../src/utils/api', () => ({
  keysApi: { get: vi.fn(), put: vi.fn(), challenge: vi.fn() },
  authApi: { logout: vi.fn() },
  encryptionApi: { stats: vi.fn().mockResolvedValue({ mode: 'shadow', tables: {}, total: { rows: 0, plain: 0, current: 0, older: 0, with_backup: 0, restored_backup: 0, locked_with_backup: 0 } }) }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

const USER = '00000000-0000-4000-8000-000000000001'
const PASS = 'a perfectly unremarkable phrase'
// Real PBKDF2 at 600,000 iterations runs where the page makes or re-wraps a key. Under load (the whole unit suite at once) it
// can take seconds, so waits that cover it get an explicit time. Records the tests build beforehand use 1,000 iterations.
const CRYPTO_WAIT = { timeout: 20000 }
const IT = 1000
 // #394: the server's challenge, sealed to the public key of the record in use; the page must send this value back as the proof.
const PROOF = 'P'.repeat(43)
const challengeFor = (publicKey) => keysApi.challenge.mockImplementation(async () => ({ challenge: await sealJson(publicKey, proofInfo(USER), { proof: PROOF }), expires_in: 300 }))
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

// #787: every string the page keeps in its hooks (React's state for this component, both fiber copies), so a test can show
// that a passphrase is gone from component state, not only from the screen.
function pageStateStrings(container) {
  const rootKey = Object.keys(container).find((key) => key.startsWith('__reactContainer$'))
  const fibers = []
  const walk = (fiber) => {
    for (let f = fiber; f; f = f.sibling) {
      if (f.type === PrivacySettingsPage) fibers.push(f, f.alternate)
      walk(f.child)
    }
  }
  walk(container[rootKey])
  if (fibers.length === 0) throw new Error('PrivacySettingsPage fiber not found')
  const out = []
  const seen = new WeakSet()
  const collect = (value, depth) => {
    if (typeof value === 'string') { out.push(value); return }
    if (!value || typeof value !== 'object' || depth > 4 || seen.has(value)) return
    seen.add(value)
    for (const inner of Object.values(value)) collect(inner, depth + 1)
  }
  for (const fiber of fibers) {
    for (let hook = fiber?.memoizedState; hook; hook = hook.next) {
      collect(hook.memoizedState, 0)
      collect(hook.baseState, 0)
      collect(hook.queue?.lastRenderedState, 0)
    }
  }
  return out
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
    challengeFor(record.public_key)
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'I forgot my passphrase' }))
    // The recovery code box asks the browser not to fill, fix or capitalize it.
    const box = screen.getByLabelText('Recovery code')
    expect(box).toHaveAttribute('spellcheck', 'false')
    expect(box).toHaveAttribute('autocomplete', 'off')
    expect(box).toHaveAttribute('autocapitalize', 'off')
    expect(screen.getByLabelText('New passphrase')).toHaveAttribute('autocomplete', 'new-password')
    await user.type(screen.getByLabelText('Recovery code'), recoveryCode.toLowerCase())
    await user.type(screen.getByLabelText('New passphrase'), 'my brand new long passphrase')
    await user.type(screen.getByLabelText('Repeat new passphrase'), 'my brand new long passphrase')
    await user.click(screen.getByRole('button', { name: 'Recover' }))
    await screen.findByText('Unlocked', undefined, CRYPTO_WAIT)
    expect(keysApi.put).toHaveBeenCalledTimes(1)
    expect(keysApi.put.mock.calls[0][0].public_key).toEqual(record.public_key)
    expect(keysApi.put.mock.calls[0][1]).toBe(PROOF) // the challenge, opened with the recovered key
    expect(JSON.stringify(keysApi.put.mock.calls[0][0])).not.toContain('my brand new')
  })

  it('changing the passphrase sends the proof opened with the unlocked key; a challenge for another key saves nothing', async () => {
    const { record } = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    const other = await makeKeys({ passphrase: PASS, userId: USER, iterations: IT })
    keysApi.get.mockResolvedValue(record)
    challengeFor(other.record.public_key) // a challenge this key cannot open
    renderPage()
    expect(await screen.findByLabelText('Passphrase')).toHaveAttribute('autocomplete', 'current-password')
    await user.type(screen.getByLabelText('Passphrase'), PASS)
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByText('Unlocked', undefined, CRYPTO_WAIT)
    const change = async () => {
      await user.type(screen.getByLabelText('Current passphrase'), PASS)
      await user.type(screen.getByLabelText('New passphrase'), 'my brand new long passphrase')
      await user.type(screen.getByLabelText('Repeat new passphrase'), 'my brand new long passphrase')
      await user.click(screen.getByRole('button', { name: 'Change passphrase' }))
    }
    await change()
    expect(await screen.findByRole('alert', undefined, CRYPTO_WAIT)).toHaveTextContent('Your key did not open the check from our server.')
    expect(keysApi.put).not.toHaveBeenCalled()
    challengeFor(record.public_key)
    for (const label of ['Current passphrase', 'New passphrase', 'Repeat new passphrase']) await user.clear(screen.getByLabelText(label))
    await change()
    await screen.findByText('Your passphrase is changed.', undefined, CRYPTO_WAIT)
    expect(keysApi.put).toHaveBeenCalledTimes(1)
    expect(keysApi.put.mock.calls[0][1]).toBe(PROOF)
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

  it('links to the public privacy page (#401)', async () => {
    renderPage()
    await screen.findByRole('button', { name: 'Turn on private drafts' })
    expect(screen.getByRole('link', { name: 'How locked drafts are kept private' })).toHaveAttribute('href', '/privacy')
  })
})
