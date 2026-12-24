// Rule forms left without saving, by rule id ('new' for a new rule): { form, version }, the version the text was typed over. Kept in memory
// only, because rule text is private. While there is one, the browser asks before the page is closed or loaded again (Safari on iPhone may not).
const forms = new Map()
const warn = (event) => event.preventDefault()

export const keptForm = (id) => forms.get(id)

export function keepForm(id, kept) {
  forms.set(id, kept)
  window.addEventListener('beforeunload', warn)
}

/** Forgets a form, or all of them with no id. Returns what was kept. */
export function forgetForm(id) {
  const kept = forms.get(id)
  if (id === undefined) forms.clear()
  else forms.delete(id)
  if (forms.size === 0) window.removeEventListener('beforeunload', warn)
  return kept
}

/** The page itself changed the rule from `version - 1` to `version` (its switch), so text typed over the first can be saved over the second. */
export function raiseKeptVersion(id, version) {
  const kept = forms.get(id)
  if (kept?.version === version - 1) keepForm(id, { ...kept, version })
}

// Switches on their way to the server. The rules are read after them, so a form never opens on the version before one.
let switches = Promise.resolve()
export const switchesDone = () => switches
export function waitForSwitch(sent) {
  switches = Promise.allSettled([switches, sent])
}
