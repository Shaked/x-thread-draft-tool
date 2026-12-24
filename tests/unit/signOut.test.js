import { afterEach, expect, it, vi } from 'vitest'
import { signOut } from '../../src/components/LogoutButton.jsx'
import { keepForm, keptForm } from '../../src/utils/writingRules/unsaved.js'

vi.mock('../../src/utils/api', () => ({ authApi: { logout: vi.fn(async () => {}) } }))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn(async () => {}) }))
afterEach(() => vi.unstubAllGlobals())

it('signing out forgets unsaved rules, so the browser does not ask to stay on a page with no session', async () => {
  const assign = vi.fn(() => expect(keptForm('new')).toBeUndefined())
  vi.stubGlobal('location', { assign })
  keepForm('new', { form: {} })
  await signOut()
  expect(assign).toHaveBeenCalledWith('/')
})
