import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { keysApi } from '../../src/utils/api'
import { lock } from '../../src/utils/privateKeySession'
import { IT, USER, renderPage } from './helpers/privacySettingsPage.jsx'

vi.mock('../../src/utils/api', () => ({
  keysApi: { get: vi.fn(), put: vi.fn(), challenge: vi.fn() },
  authApi: { logout: vi.fn() },
  encryptionApi: { stats: vi.fn().mockResolvedValue({ mode: 'shadow', tables: {}, total: { rows: 0, plain: 0, current: 0, older: 0, with_backup: 0, restored_backup: 0, locked_with_backup: 0 } }) }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

describe('PrivacySettingsPage', { timeout: 40000 }, () => {
  // The module's test-only floor (not exported) lets the records built here use 1,000 iterations.
  beforeAll(() => { globalThis.__XT_TEST_MIN_ITERATIONS__ = IT })
  afterAll(() => { delete globalThis.__XT_TEST_MIN_ITERATIONS__ })
  beforeEach(() => {
    vi.clearAllMocks()
    lock()
    localStorage.clear()
    sessionStorage.clear()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true })
    keysApi.get.mockResolvedValue(null)
    keysApi.put.mockImplementation(async (record) => record)
  })
  afterEach(() => {
    cleanup()
    lock()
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
