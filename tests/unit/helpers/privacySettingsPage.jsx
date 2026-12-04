import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PrivacySettingsPage from '../../../src/pages/PrivacySettingsPage.jsx'
import { keysApi } from '../../../src/utils/api'
import { CurrentUserContext } from '../../../src/utils/currentUser'
import { ViewAsContext } from '../../../src/utils/viewAs'
import { proofInfo, sealJson } from '../../../src/utils/sealedBox'

// Shared by the PrivacySettingsPage test files (split by topic, #793). Each test file calls vi.mock itself.
export const USER = '00000000-0000-4000-8000-000000000001'
export const PASS = 'a perfectly unremarkable phrase'
// Real PBKDF2 at 600,000 iterations runs where the page makes or re-wraps a key. Under load (the whole unit suite at once) it
// can take seconds, so waits that cover it get an explicit time. Records the tests build beforehand use 1,000 iterations.
export const CRYPTO_WAIT = { timeout: 20000 }
export const IT = 1000
 // #394: the server's challenge, sealed to the public key of the record in use; the page must send this value back as the proof.
export const PROOF = 'P'.repeat(43)
export const challengeFor = (publicKey) => keysApi.challenge.mockImplementation(async () => ({ challenge: await sealJson(publicKey, proofInfo(USER), { proof: PROOF }), expires_in: 300 }))
export const CODE_SHAPE = /^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/

export function renderPage({ viewAs = null } = {}) {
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
export function pageStateStrings(container) {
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

export const webStorageKeys = () => ({
  local: Object.keys(localStorage),
  session: Object.keys(sessionStorage)
})
