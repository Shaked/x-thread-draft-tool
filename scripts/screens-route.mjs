// The `Screens:` value of a changelog entry (#805): one path starting with a single "/" (no "//", no "." or "..", no
// spaces), lower case, and optionally " signed out" (#814 review: a login page is only seen signed out). `Screens: /` alone
// takes the picture as the admin. Shared by the changelog check, the picture job and the deploy notice, which import only
// this file.
export const SCREENS_ROUTE = /^\/(?!.*\/\/)[a-z0-9/_-]*$/

/** Pure: { route, user } for a valid `Screens:` value (user 'admin' or 'out'), or null. */
export function parseScreens(value) {
  const match = /^(\S+)( signed out)?$/.exec(String(value || '').trim())
  if (!match || !SCREENS_ROUTE.test(match[1])) return null
  return { route: match[1], user: match[2] ? 'out' : 'admin' }
}
