import { createContext, useContext } from 'react'

// The signed-in user from GET /api/auth/me (null when signed out). `user.admin` is true only for the admin (#368):
// the About page's "See what changed" link and the changelog page exist only for that user. The server still answers 404 to everyone else.
export const CurrentUserContext = createContext(null)

export const useCurrentUser = () => useContext(CurrentUserContext)

// The one place that decides what the browser shows to the admin (#285). The server still answers 404 to everyone else.
export const isAdmin = (user) => user?.role === 'admin'

/** The writing rules pages and their menu entry (#1053). The server still answers 403 to an account without the flag. */
export const hasWritingRules = (user) => user?.flags?.writing_rules === 'on'

/** The Markers page and its menu entry (#1148): the flag `mark_kinds`, on top of marks. The server answers 403 without `mark_kinds`. */
export const hasMarkers = (user) => user?.flags?.marks === 'on' && user?.flags?.mark_kinds === 'on'

export const hasMarkHooks = (user) => user?.flags?.marks === 'on' && user?.flags?.mark_hooks === 'on' && !user?.view_as
