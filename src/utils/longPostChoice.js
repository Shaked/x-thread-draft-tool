// #719: the user's choice to keep a post over 280, remembered per post id in this browser. Storage can be blocked: then
// the choice lasts until the page reloads.
const KEY = (postId) => `xt-keep-long:${postId}`
const memory = new Set()

export function isKeptLong(postId) {
  if (memory.has(postId)) return true
  try {
    return localStorage.getItem(KEY(postId)) === '1'
  } catch {
    return false
  }
}

export function keepLong(postId) {
  memory.add(postId)
  try {
    localStorage.setItem(KEY(postId), '1')
  } catch {
    // blocked storage: the in-memory choice stays
  }
}
