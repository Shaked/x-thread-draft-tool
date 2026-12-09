// The editor's screen state as one value (#913). Priority is the order below; the first that holds wins.
//   loading     the draft is being fetched
//   load-error  the draft did not open (also a missing draft, or a locked one that does not open with the key)
//   locked      a locked draft that is not open yet: the unlock screen, then a moment while it opens
//   conflict    another app changed the draft: autosave is paused until the user chooses
//   published   read-only: published here or in another app
//   signed-out  a save or check got 401: the text stays for the user to copy
//   editing     the normal editor
export function screenStateOf({ loading, error, sealedDraft, draft, conflict, published, signedOut }) {
  if (loading) return 'loading'
  if (error) return 'load-error'
  if (sealedDraft && !draft) return 'locked'
  if (!draft) return 'load-error'
  if (conflict) return 'conflict'
  if (published) return 'published'
  if (signedOut) return 'signed-out'
  return 'editing'
}
