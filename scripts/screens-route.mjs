// The `Screens:` value of a changelog entry (#805): one path starting with a single "/" (no "//", no "." or "..", no
// spaces), lower case, and optionally " signed out" (#814 review: a login page is only seen signed out) or " mark mode" (the
// editor in Mark mode). `Screens: /` alone takes the picture as the admin. `/draft/sample` is a sample draft that the picture
// job makes, because a real draft's address is not known before. Shared by the changelog check, the picture job and the deploy notice, which import only
// this file.
export const SCREENS_ROUTE = /^\/(?!.*\/\/)[a-z0-9/_-]*$/

export const SAMPLE_DRAFT = '/draft/sample'

/** Pure: { route, user } for a valid `Screens:` value (user 'admin' or 'out'), with `mark: true` for Mark mode, or null. */
export function parseScreens(value) {
  const match = /^(\S+)( signed out| mark mode)?$/.exec(String(value || '').trim())
  if (!match || !SCREENS_ROUTE.test(match[1])) return null
  const mark = match[2] === ' mark mode'
  if (mark && match[1] !== SAMPLE_DRAFT) return null // only a draft has Mark mode
  return { route: match[1], user: match[2] === ' signed out' ? 'out' : 'admin', ...(mark ? { mark } : {}) }
}
