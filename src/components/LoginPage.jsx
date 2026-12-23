import { useEffect, useState } from 'react'
import { authApi } from '../utils/api'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Hero from '../ui/Hero'
import Inline from '../ui/Inline'
import Page from '../ui/Page'
import Stack from '../ui/Stack'

// What a visitor gets, in three short points with a line icon each. Every point is true on production today (#850).
const TAGLINE = 'Draft X threads. Nothing is posted to X.'
const POINTS = [
  { icon: 'agent', text: 'Write from your AI app (MCP) or the API' },
  { icon: 'lock', text: 'Lock a draft: your browser encrypts it' },
  { icon: 'share', text: 'Share with a link that expires' }
]

// The last answer of GET /api/auth/providers is kept here, so the next visit paints both buttons at once (#847).
export const X_KNOWN_KEY = 'xt-signin-x'

function readKnownX() {
  try {
    const value = localStorage.getItem(X_KNOWN_KEY)
    return value === '1' ? true : value === '0' ? false : null
  } catch {
    return null // slop-ok: storage can be blocked; the page then waits for the server
  }
}

function writeKnownX(on) {
  try {
    localStorage.setItem(X_KNOWN_KEY, on ? '1' : '0')
  } catch {
    // slop-ok: storage can be blocked; the answer is only a head start
  }
}

// The longest the page holds both buttons back while it waits for the providers answer (nothing remembered yet).
export const PROVIDERS_WAIT_MS = 1500

// Whether the providers answer says X sign-in is on (#830). true: show the button, false: hide it, null: not known yet.
// The remembered answer paints first; the server's answer then wins, and the button is never left showing once the
// server says x:false (#847).
export function useXEnabled() {
  const [xEnabled, setXEnabled] = useState(readKnownX)

  useEffect(() => {
    let live = true
    // Do not wait for ever: after this long without an answer, GitHub shows alone (an answer that comes later still wins).
    const cap = setTimeout(() => live && setXEnabled((known) => known ?? false), PROVIDERS_WAIT_MS)
    authApi
      .providers()
      .then((res) => {
        const on = res?.x === true
        writeKnownX(on)
        if (live) setXEnabled(on)
      })
      .catch(() => live && setXEnabled((known) => known ?? false))
    return () => {
      live = false
      clearTimeout(cap)
    }
  }, [])
  return xEnabled
}

export default function LoginPage({ suspended = false, signInError = false }) {
  // Which sign-in was clicked ('github' or 'x'): only that button shows its loading label, the other is disabled (#965).
  const [provider, setProvider] = useState(null)
  const [error, setError] = useState(null)
  const xEnabled = useXEnabled()

  const handleXLogin = () => {
    setProvider('x')
    setError(null)
    authApi.loginWithX()
  }

  const handleGitHubLogin = () => {
    try {
      setProvider('github')
      setError(null)
      // Redirects to /api/auth/login, which starts the GitHub OAuth flow.
      authApi.login()
    } catch (err) {
      console.error('Login error:', err)
      setError(err.message || 'Failed to sign in')
      setProvider(null)
    }
  }

  return (
    <Page width="form">
      <Stack gap={4}>
        <Hero title="X Thread Draft Tool" tagline={TAGLINE} points={POINTS} />
        {suspended && <Banner tone="danger" role="alert">This account is suspended.</Banner>}
        {signInError && !suspended && <Banner tone="danger" role="alert">Sign-in did not finish. Please try again.</Banner>}
        <Stack gap={2}>
          <Button
            variant="primary"
            size="lg"
            fullWidth
            brand="github"
            loading={provider === 'github'}
            disabled={provider === 'x'}
            reserve={xEnabled === null}
            loadingLabel="Redirecting to GitHub…"
            onClick={handleGitHubLogin}
          >
            Sign in with GitHub
          </Button>
          {xEnabled === true && (
            <Button variant="secondary" size="lg" fullWidth brand="x"
              loading={provider === 'x'}
              loadingLabel="Redirecting to X…"
              disabled={provider === 'github'}
              onClick={handleXLogin}
            >
              Sign in with X
            </Button>
          )}
          {xEnabled === null && (
            // Nothing remembered yet: both buttons are held (hidden) until the answer arrives, so they appear on the same paint.
            <Button variant="secondary" size="lg" fullWidth brand="x" reserve>
              Sign in with X
            </Button>
          )}
          {error && <Banner tone="danger" role="alert">{error}</Banner>}
        </Stack>
        <Inline align="center">
          <Button variant="ghost" size="sm" href="/llms.txt">
            For AI agents and developers
          </Button>
        </Inline>
      </Stack>
    </Page>
  )
}
