// #719: the user's choice to keep a post over 280, remembered per post id in this browser. Storage can be blocked: then
// the choice lasts until the page reloads.
// The key holds the draft id too: post ids are only unique inside one draft.
const KEY = (postId, draftId) => `xt-keep-long:${draftId ?? ''}:${postId}`
const memory = new Set()

export function isKeptLong(postId, draftId) {
  if (memory.has(KEY(postId, draftId))) return true
  try {
    return localStorage.getItem(KEY(postId, draftId)) === '1'
  } catch {
    return false
  }
}

export function keepLong(postId, draftId) {
  memory.add(KEY(postId, draftId))
  try {
    localStorage.setItem(KEY(postId, draftId), '1')
  } catch {
    // blocked storage: the in-memory choice stays
  }
}
