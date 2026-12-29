import { lazy, Suspense, useState, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { authApi } from './utils/api'
import { CurrentUserContext, hasMarkers, hasWritingRules, isAdmin } from './utils/currentUser'
import ViewAsBar from './components/ViewAsBar'
import LinkedNotice from './components/LinkedNotice'
import { ViewAsContext } from './utils/viewAs'
import LoginPage from './components/LoginPage'
import DraftList from './components/DraftList'
import DraftEditor from './pages/DraftEditor'
import UploadPage from './pages/UploadPage'
import XThreadPreviewPage from './pages/XThreadPreviewPage'
import TokensPage from './pages/TokensPage'
import AppsPage from './pages/AppsPage'
import PrivacySettingsPage from './pages/PrivacySettingsPage'
import AboutPage from './pages/AboutPage'
import { applyTheme, getTheme } from './utils/theme'
import { applyFlags, FLAGS_CHANGED, forgetFlags } from './utils/skin'
import { clearCachedDrafts } from './utils/draftCache'
import { ToastProvider } from './ui/Toast'
import { ConfirmProvider } from './ui/Dialog'
import LoadBoundary from './ui/LoadBoundary'
import { Recovering } from './ui/RootBoundary'
import Page from './ui/Page'
import Skeleton from './ui/Skeleton'
import Inline from './ui/Inline'
import Logo from './ui/Logo'
import Stack from './ui/Stack'

// The admin area is its own chunk that only an admin's browser asks for (#285). Keep this the only import of it.
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout'))
const WritingRulesPage = lazy(() => import('./pages/WritingRulesPage'))
const MarkersPage = lazy(() => import('./pages/MarkersPage'))
const BotHooksPage = lazy(() => import('./pages/BotHooksPage'))

// A page in its own file. A deploy since this tab loaded removes the old file (#551): the page loads the new version by itself.
const lazyPage = (page) => (
  <LoadBoundary fallback={<Recovering />}>
    <Suspense fallback={<div className="loading">Loading...</div>}>{page}</Suspense>
  </LoadBoundary>
)

function App() {
  const [user, setUser] = useState(null)
  // A suspended account: the server says so (me), or the sign-in callback sent the browser to /?suspended=1.
  const [suspended, setSuspended] = useState(() => new URLSearchParams(window.location.search).get('suspended') === '1')
  // The sign-in callback sent the browser to /?signin_error=1 after a denied or invalid sign-in (#904).
  const [signInError] = useState(() => new URLSearchParams(window.location.search).get('signin_error') === '1')
  useEffect(() => {
    applyTheme(getTheme())
  }, [])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Start the sign-in buttons' answer with the session check, so the signed-out page does not wait for it (#847).
    authApi.providers().catch(() => {}) // slop-ok: the sign-in page asks again and handles the failure
    authApi
      .me()
      .then(async (res) => {
        // The look flags come from the server (#956): /api/auth/me says what this account gets after the audience of each flag
        // is applied. A value stored on this device is only a copy for the first paint, never the answer. Signed out: the defaults.
        if (res.user) applyFlags(res.user.flags)
        else forgetFlags()
        setUser(res.user ?? null)
        if (res.suspended === true) setSuspended(true)
        // Nobody is signed in (a session that ended elsewhere, such as the consent page's sign-out): no
        // draft text may stay cached in this browser. Only an explicit answer clears it, never an offline error.
        if (!res.user) clearCachedDrafts()
      })
      .catch((err) => {
        console.error('Failed to load session:', err)
        applyFlags(null)
        setUser(null)
      })
      .finally(() => setLoading(false))
  }, [])

  // The admin changed a flag on the Flags page (#956): the flags of this account in the user object (the Viewers panel reads them)
  // may have changed with it, so ask again. A failed answer keeps what the app has.
  useEffect(() => {
    const refresh = () =>
      authApi
        .me()
        .then((res) => {
          if (!res.user) return
          applyFlags(res.user.flags)
          setUser(res.user)
        })
        .catch(() => {}) // slop-ok: the next page load asks again
    window.addEventListener(FLAGS_CHANGED, refresh)
    return () => window.removeEventListener(FLAGS_CHANGED, refresh)
  }, [])

  if (loading) {
    return (
      <div className="app">
        <Page width="narrow">
          <Stack gap={4}>
            <Inline gap={2} align="center">
              <Logo size="lg" />
              <strong>X Thread Draft Tool</strong>
            </Inline>
            <Skeleton lines={3} />
          </Stack>
        </Page>
      </div>
    )
  }

  const rulesPage = user ? lazyPage(<WritingRulesPage />) : <LoginPage suspended={suspended} signInError={signInError} />
  const presetPage = user ? lazyPage(<WritingRulesPage presets />) : <LoginPage suspended={suspended} signInError={signInError} />
  return (
    <CurrentUserContext.Provider value={user}>
    <ViewAsContext.Provider value={user?.view_as ?? null}>
    <ToastProvider>
    <BrowserRouter>
    <ConfirmProvider>
      <ViewAsBar />
      {user && <LinkedNotice />}
      <div className="app">
        <Routes>
          <Route
            path="/"
            element={
              user ? (
                <DraftList user={user} />
              ) : (
                <LoginPage suspended={suspended} signInError={signInError} />
              )
            }
          />
          <Route
            path="/draft/:id"
            element={<DraftEditor user={user} />}
          />
          <Route
            path="/settings/tokens"
            element={user ? <TokensPage /> : <LoginPage suspended={suspended} signInError={signInError} />}
          />
          <Route
            path="/settings/bot-hooks"
            element={user ? lazyPage(<BotHooksPage key={user.id} user={user} />) : <LoginPage suspended={suspended} signInError={signInError} />}
          />
          <Route
            path="/settings/apps"
            element={user ? <AppsPage /> : <LoginPage suspended={suspended} signInError={signInError} />}
          />
          {/* Reachable by URL only, no menu entry, until #394 locks drafts (owner default, 2026-12-02). */}
          <Route
            path="/settings/privacy"
            element={user ? <PrivacySettingsPage /> : <LoginPage suspended={suspended} signInError={signInError} />}
          />
          {/* Behind the flag `writing_rules` (#1053): with it off the path is unknown, so the catch-all below answers it. */}
          {(!user || hasWritingRules(user)) && (
            <>
              <Route path="/settings/rules" element={rulesPage} />
              <Route path="/settings/rules/preset" element={presetPage} />
              <Route path="/settings/rules/preset/:preset" element={presetPage} />
              <Route path="/settings/rules/:id" element={rulesPage} />
            </>
          )}
          {(!user || hasMarkers(user)) && (
            <Route path="/settings/markers" element={user ? lazyPage(<MarkersPage key={user.id} userId={user.id} />) : <LoginPage suspended={suspended} signInError={signInError} />} />
          )}
          <Route
            path="/about"
            element={user ? <AboutPage /> : <LoginPage suspended={suspended} signInError={signInError} />}
          />
          {/* Admin only (#484): the changelog moved under /admin. For anyone else this path is unknown, so the catch-all below answers it. */}
          {isAdmin(user) && <Route path="/changelog" element={<Navigate to="/admin/changelog" replace />} />}
          {/* Admin only (#482): for anyone else this path is unknown, so the catch-all below answers it. */}
          {isAdmin(user) && (
            <Route
              path="/admin/*"
              element={lazyPage(<AdminLayout />)}
            />
          )}
          {/* A one-time upload link (#418): no sign-in; the token is in the fragment. */}
          <Route path="/upload" element={<UploadPage />} />
          <Route
            path="/x-thread-preview/:token"
            element={<XThreadPreviewPage />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </ConfirmProvider>
    </BrowserRouter>
    </ToastProvider>
    </ViewAsContext.Provider>
    </CurrentUserContext.Provider>
  )
}

export default App
