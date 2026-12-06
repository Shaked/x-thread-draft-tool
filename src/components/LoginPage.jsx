import { useEffect, useState } from 'react'
import { authApi } from '../utils/api'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Card from '../ui/Card'
import Icon from '../ui/Icon'
import Inline from '../ui/Inline'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Stack from '../ui/Stack'

// What a visitor gets. Each line has a line icon from src/ui/Icon.
const FEATURES = [
  { icon: 'compose', text: 'Compose multi-tweet threads' },
  { icon: 'image', text: 'Add images and embed tweets' },
  { icon: 'sync', text: 'Auto-save and cloud sync' },
  { icon: 'share', text: 'Share drafts with unique links' },
  { icon: 'export', text: 'Export to JSON or Markdown' }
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

export default function LoginPage({ suspended = false }) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  // Sign in with X (#830). true: show the button, false: hide it, null: not known yet. The remembered answer paints
  // first; the server's answer then wins, and the button is never left showing once the server says x:false (#847).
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

  const handleXLogin = () => {
    setLoading(true)
    setError(null)
    authApi.loginWithX()
  }

  const handleGitHubLogin = () => {
    try {
      setLoading(true)
      setError(null)
      // Redirects to /api/auth/login, which starts the GitHub OAuth flow.
      authApi.login()
    } catch (err) {
      console.error('Login error:', err)
      setError(err.message || 'Failed to login')
      setLoading(false)
    }
  }

  return (
    <Page width="narrow">
      <Stack gap={4}>
        <PageHeader
          title="X Thread Draft Tool"
          subtitle="Compose, manage, and export Twitter/X threads with ease"
          bar={false}
        />
        <Card padding="md">
          <Stack gap={4}>
            <Stack gap={3}>
              {FEATURES.map((feature) => (
                <Inline key={feature.text} gap={3} align="start">
                  <Icon name={feature.icon} />
                  <span>{feature.text}</span>
                </Inline>
              ))}
            </Stack>
            {suspended && <Banner tone="danger" role="alert">This account is suspended.</Banner>}
            <Button
              variant="primary"
              size="lg"
              fullWidth
              loading={loading}
              reserve={xEnabled === null}
              loadingLabel="Redirecting to GitHub…"
              onClick={handleGitHubLogin}
            >
              Sign in with GitHub
            </Button>
            {xEnabled === true && (
              <Button variant="secondary" size="lg" fullWidth disabled={loading} onClick={handleXLogin}>
                Sign in with X
              </Button>
            )}
            {xEnabled === null && (
              // Nothing remembered yet: both buttons are held (hidden) until the answer arrives, so they appear on the same paint.
              <Button variant="secondary" size="lg" fullWidth reserve>
                Sign in with X
              </Button>
            )}
            {error && <Banner tone="danger" role="alert">{error}</Banner>}
          </Stack>
        </Card>
        <Banner tone="info" role="none">
          No sign-up required. Just authenticate with GitHub{xEnabled === true ? ' or X' : ''} to start drafting threads.
        </Banner>
      </Stack>
    </Page>
  )
}
