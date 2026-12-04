import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { keysApi } from '../../src/utils/api'
import { getUnlocked, lock } from '../../src/utils/privateKeySession'
import { makeKeys } from '../../src/utils/privateKeys'
import { CRYPTO_WAIT, IT, PASS, PROOF, USER, challengeFor, renderPage, webStorageKeys } from './helpers/privacySettingsPage.jsx'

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
})
