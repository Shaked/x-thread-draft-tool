// The `Screens:` route of a changelog entry (#805): one path starting with a single "/" (no "//", no "." or "..", no
// spaces), lower case. Shared by the changelog check, the picture job and the deploy notice, which import only this file.
export const SCREENS_ROUTE = /^\/(?!\/)[a-z0-9/_-]*$/
