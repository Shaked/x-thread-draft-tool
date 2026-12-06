import { useEffect, useState } from 'react'
import { authApi } from '../utils/api'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Card from '../ui/Card'
import Icon from '../ui/Icon'
import Inline from '../ui/Inline'
import Logo from '../ui/Logo'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Stack from '../ui/Stack'

// What a visitor gets. Each line has a line icon from src/ui/Icon. Every line is true on production today (#850).
const FEATURES = [
  { icon: 'compose', text: 'Write threads in English or Hebrew, with images and embedded tweets' },
  { icon: 'agent', text: 'Connect your AI app as an MCP connector, and it writes and edits drafts for you' },
  { icon: 'sync', text: 'Agents can write, edit, share and export drafts through the API' },
  { icon: 'lock', text: 'Lock a draft: your browser encrypts it, and AI apps do not get what you wrote in it' },
  { icon: 'share', text: 'Share a draft with a link that expires, or export and copy it' }
]

export default function LoginPage({ suspended = false }) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  // The X button shows only when the server says Sign in with X is set up (#830).
  const [xEnabled, setXEnabled] = useState(false)

  useEffect(() => {
    let live = true
    authApi
      .providers()
      .then((res) => live && setXEnabled(res?.x === true))
      .catch(() => {})
    return () => {
      live = false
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
        <Logo size="lg" />
        <PageHeader
          title="X Thread Draft Tool"
          subtitle="Draft X threads on the web or from your AI app. Drafts stay private, and nothing is posted to X for you."
          bar={false}
        />
        <Card padding="md">
          <Stack gap={4}>
            <Stack gap={3}>
              {FEATURES.map((feature) => (
                <Inline key={feature.text} gap={3} align="start" wrap={false}>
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
              loadingLabel="Redirecting to GitHub…"
              onClick={handleGitHubLogin}
            >
              Sign in with GitHub
            </Button>
            {xEnabled && (
              <Button variant="secondary" size="lg" fullWidth disabled={loading} onClick={handleXLogin}>
                Sign in with X
              </Button>
            )}
            {error && <Banner tone="danger" role="alert">{error}</Banner>}
          </Stack>
        </Card>
        <Inline align="center">
          <Button variant="ghost" size="sm" href="/llms.txt">
            For AI agents and developers
          </Button>
        </Inline>
        <Banner tone="info" role="none">
          No sign-up required. Just authenticate with GitHub{xEnabled ? ' or X' : ''} to start drafting threads.
        </Banner>
      </Stack>
    </Page>
  )
}
