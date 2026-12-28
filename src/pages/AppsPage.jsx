import { useEffect, useState } from 'react'
import { grantsApi } from '../utils/api'
import { connectEntries, PASTE_IN, PASTE_PLACES } from '../utils/connectApps'
import Badge from '../ui/Badge'
import Banner from '../ui/Banner'
import Card from '../ui/Card'
import { useConfirm } from '../ui/Dialog'
import IconButton from '../ui/IconButton'
import Inline from '../ui/Inline'
import { useViewAsReason } from '../utils/viewAs'
import CodeBlock from '../ui/CodeBlock'
import CopyButton from '../ui/CopyButton'
import { List, ListItem } from '../ui/List'
import ReadingPage from '../components/ReadingPage'
import Section from '../ui/Section'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'
import { useToast } from '../ui/Toast'

const formatDate = (value) => (value ? new Date(value).toLocaleDateString() : '—')

const resourceLabel = (resource) => (resource.endsWith('/api/mcp') ? 'Agent connector' : 'API')

export default function AppsPage() {
  const toast = useToast()
  const copyFailed = () => toast({ message: 'Failed to copy to clipboard', tone: 'danger' })
  const ask = useConfirm()
  const reason = useViewAsReason()
  const [grants, setGrants] = useState([])
  const [grantsLoading, setGrantsLoading] = useState(true)
  const [grantsError, setGrantsError] = useState(null)
  const [grantsStatus, setGrantsStatus] = useState('')

  const loadGrants = () => grantsApi.list().then(
    (data) => {
      setGrantsError(null)
      setGrants(data.grants || [])
    },
    (err) => setGrantsError(err.message)
  ).finally(() => setGrantsLoading(false))

  useEffect(() => {
    loadGrants()
  }, [])

  const handleRevokeGrant = async (grant) => {
    const confirmed = await ask({
      title: 'Revoke access?',
      body: `Revoke access for ${grant.client_name}? It stops working right away.`,
      confirmLabel: 'Revoke access',
      tone: 'danger'
    })
    if (!confirmed) return
    setGrantsError(null)
    setGrantsStatus('')
    try {
      await grantsApi.revoke(grant.id)
      setGrantsStatus(`Access for ${grant.client_name} was revoked.`)
      await loadGrants()
    } catch (err) {
      setGrantsError(err.message)
    }
  }

  return (
    <ReadingPage
      title="Connected apps"
      related={{ to: '/settings/tokens', label: 'API tokens', description: 'Manage API access for your agents.' }}
    >
      <Stack gap={8}>
        <Section title="Connect an AI app">
          <Card padding="none">
            <List>
              {connectEntries(`${window.location.origin}/api/mcp`).map((entry) => (
                <ListItem key={entry.id} title={entry.name} meta={[entry.hint]}>
                  <CodeBlock code={entry.copy} copyLabel={entry.copyLabel} onCopyFail={copyFailed} />
                </ListItem>
              ))}
            </List>
          </Card>
          <p>You approve each app once with your GitHub sign-in. Remove it any time below.</p>
        </Section>

        <Section
          title="Use with AI apps"
          description="Some apps only show a thread as text. If yours does, paste one of these texts into the app's own instructions. Each one is a plain sentence, and it publishes nothing."
        >
          <Section title="English" headingLevel={3}>
            <Card>
              <blockquote lang="en" dir="auto">{PASTE_IN.en}</blockquote>
            </Card>
            <Inline>
              <CopyButton text={PASTE_IN.en} label="Copy English text" onFail={copyFailed} />
            </Inline>
          </Section>
          <Section title="Hebrew" headingLevel={3}>
            <Card>
              <blockquote lang="he" dir="auto">{PASTE_IN.he}</blockquote>
            </Card>
            <Inline>
              <CopyButton text={PASTE_IN.he} label="Copy Hebrew text" onFail={copyFailed} />
            </Inline>
          </Section>
          <Section title="Where to paste it" headingLevel={3}>
            <Card padding="none">
              <List>
                {PASTE_PLACES.map((place) => (
                  <ListItem key={place.name} title={`${place.name}:`} meta={[place.where]} />
                ))}
              </List>
            </Card>
          </Section>
        </Section>

        <Section
          title="Connected apps"
          description="Apps and agents you have signed in with. Revoking one signs it out right away. You can connect it again later."
        >
          {grantsError && <Banner tone="danger" role="alert">{grantsError}</Banner>}
          <p role="status" aria-live="polite">{grantsStatus}</p>
          {grantsLoading ? (
            <Skeleton variant="row" lines={2} />
          ) : grants.length === 0 ? (
            <p>No apps are connected. To connect one, use Connect an AI app above.</p>
          ) : (
            <Card padding="none">
              <List>
                {grants.map((grant) => {
                  const revoked = !!grant.revoked_at
                  return (
                    <ListItem
                      key={grant.id}
                      title={grant.client_name}
                      badge={<Badge tone={revoked ? 'neutral' : 'success'}>{revoked ? 'Revoked' : 'Active'}</Badge>}
                      meta={[
                        `Used for ${resourceLabel(grant.resource)}`,
                        'Access to your drafts',
                        `Connected ${formatDate(grant.created_at)}`,
                        `Last used ${grant.last_used_at ? formatDate(grant.last_used_at) : 'never'}`,
                        ...(revoked ? [`Revoked ${formatDate(grant.revoked_at)}`] : [])
                      ]}
                      actions={
                        !revoked && (
                          <IconButton
                            icon="trash"
                            variant="danger"
                            label={`Revoke access for ${grant.client_name}`}
                            onClick={() => handleRevokeGrant(grant)}
                            disabledReason={reason}
                          />
                        )
                      }
                    />
                  )
                })}
              </List>
            </Card>
          )}
        </Section>
      </Stack>
    </ReadingPage>
  )
}
