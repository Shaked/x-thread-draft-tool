// The `Screens:` value of a changelog entry (#805): one path starting with a single "/" (no "//", no "." or "..", no
// spaces), lower case, and optionally " signed out" (#814 review: a login page is only seen signed out) or " mark mode" (the
// editor in Mark mode). `Screens: /` alone takes the picture as the admin. `/draft/sample` is a sample draft that the picture
// job makes, because a real draft's address is not known before. Shared by the changelog check, the picture job and the deploy notice, which import only
// this file.
export const SCREENS_ROUTE = /^\/(?!.*\/\/)[a-z0-9/_-]*$/

export const SAMPLE_DRAFT = '/draft/sample'

// After the page: " > <button>" for each button, tab or link to tap first, by its name on the screen, and ", nothing to see"
// when nobody can see the change. `Screens: /draft/sample mark mode > 2 marks > History` opens the History list.
const LINE = /^(\S+?)( signed out| mark mode)?((?: > [^>,]+)*)(, nothing to see)?$/

/**
 * Pure: { route, user } for a valid `Screens:` value (user 'admin' or 'out'), or null. Adds `mark: true` for Mark mode,
 * `taps` (names, in order) and `same: true` for "nothing to see".
 */
export function parseScreens(value) {
  const match = LINE.exec(String(value || '').trim())
  if (!match || !SCREENS_ROUTE.test(match[1])) return null
  const [, route, state, taps, same] = match
  if (state === ' mark mode' && route !== SAMPLE_DRAFT) return null // only a draft has Mark mode
  return {
    route,
    user: state === ' signed out' ? 'out' : 'admin',
    ...(state === ' mark mode' && { mark: true }),
    ...(taps && { taps: taps.split(' > ').slice(1).map((name) => name.trim()) }),
    ...(same && { same: true })
  }
}
