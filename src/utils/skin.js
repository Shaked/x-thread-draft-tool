// Feature flags for the look. The server decides who gets what (#956): GET /api/auth/me answers the value of each flag for
// the signed-in account, after the audience of the flag (none, admin or all) is applied. A value kept on this device never
// decides anything: it is only a copy of the last answer, so index.html can paint before the app loads.
// - Look ('xt-skin'): 'default' (the purple design system) or 'rare' (the Rare UI colours). Set as data-skin on
//   <html>; src/styles/tokens.css restyles every page from that one attribute.
// - Components ('xt-kit'): 'default' (our src/ui components) or 'rare' (some controls are the real Rare UI
//   components from src/ui/rare/, which follow the look through the same tokens). Read when a wrapper renders.

export const SKIN_KEY = 'xt-skin'
export const KIT_KEY = 'xt-kit'
const SKINS = ['default', 'rare']
const KITS = ['default', 'rare']
// Written together with the device copy, only from an answer of the server (the name is older than #956). index.html paints a stored look
// only when it is set, so a value left on the device by something else never paints.
const COPY_MARK = 'xt-admin'

/** The event the Flags page sends after a saved change, so the app asks /api/auth/me for the flags of this account again. */
export const FLAGS_CHANGED = 'xt-flags-changed'

let skinValue = 'default'
let kitValue = 'default'

// The device copy of one flag. Storage can be blocked (private mode, full); the value still applies for this page.
function copyToDevice(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Nothing is stored then; the next page load waits for the answer of the server.
  }
}

/** Takes the flag values the server gave this account (`flags` of /api/auth/me, or none when signed out). Anything unknown reads as default. */
export function applyFlags(flags) {
  skinValue = SKINS.includes(flags?.look) ? flags.look : 'default'
  kitValue = KITS.includes(flags?.components) ? flags.components : 'default'
  copyToDevice(SKIN_KEY, skinValue)
  copyToDevice(KIT_KEY, kitValue)
  copyToDevice(COPY_MARK, '1')
  return applySkin()
}

/** Removes the device copy of the look and components: nobody is signed in on this device. */
export function forgetFlags() {
  skinValue = 'default'
  kitValue = 'default'
  try {
    for (const key of [SKIN_KEY, KIT_KEY, COPY_MARK]) localStorage.removeItem(key)
  } catch {
    // Storage can be blocked; nothing is stored then.
  }
  return applySkin()
}

/** The look this account gets from the server, or 'default' before the answer arrived. */
export function getSkin() {
  return skinValue
}

/** Puts the skin on <html>. An unknown value falls back to 'default'. */
export function applySkin(value = getSkin()) {
  const next = SKINS.includes(value) ? value : 'default'
  document.documentElement.dataset.skin = next
  return next
}

/** The components this account gets from the server, or 'default' before the answer arrived. */
export function getKit() {
  return kitValue
}
