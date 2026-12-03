// The unlocked private-drafts key (#393). It lives here, in this tab's memory, and nowhere else: no localStorage,
// sessionStorage or IndexedDB. A reload, a closed tab or "Lock now" forgets it. The key is non-extractable, so even
// code that gets this object cannot read the key itself; it can only ask the browser to use it.
let unlocked = null // { privateKey: CryptoKey, publicJwk }
const listeners = new Set()

export const getUnlocked = () => unlocked

export function setUnlocked(value) {
  unlocked = value
  for (const listener of listeners) listener()
}

export const lock = () => setUnlocked(null)

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
