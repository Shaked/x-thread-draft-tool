import { useEffect, useState } from 'react'
import Card from '../../ui/Card'
import DescriptionList from '../../ui/DescriptionList'
import { List, ListItem } from '../../ui/List'
import RetryBanner from '../../ui/RetryBanner'
import Section from '../../ui/Section'
import SignupChart from '../../ui/SignupChart'
import Skeleton from '../../ui/Skeleton'
import Stack from '../../ui/Stack'
import Table from '../../ui/Table'
import { adminApi } from '../../utils/api'

const TOTALS = [
  ['users_suspended', 'Suspended users'],
  ['drafts', 'Drafts'],
  ['published_drafts', 'Published drafts'],
  ['posts', 'Posts'],
  ['images', 'Images'],
  ['api_tokens_active', 'Active API tokens'],
  ['connected_apps', 'Connected apps'],
  ['share_links_active', 'Active share links'],
  ['mcp_calls_24h', 'App calls, 24 hours'],
  ['mcp_calls_7d', 'App calls, 7 days']
]

const SIGNUP_COLUMNS = [
  { key: 'day', label: 'Day (UTC)' },
  { key: 'signups', label: 'Signups' }
]

function operationMeta({ at, http_status, webhook_status }) {
  const utc = new Date(at).toISOString().slice(0, 19).replace('T', ' ')
  const meta = [<time key="at" dir="ltr" dateTime={at}>{utc} UTC</time>]
  if (Number.isInteger(http_status)) meta.push(`App HTTP ${http_status}`)
  if (Number.isInteger(webhook_status)) meta.push(`Webhook HTTP ${webhook_status}`)
  return meta
}

export default function AdminStatsPage() {
  const [state, setState] = useState({ status: 'loading', stats: null })

  const load = () =>
    adminApi
      .stats()
      .then((stats) => setState({ status: 'ready', stats }))
      .catch(() => setState({ status: 'error', stats: null }))

  const retry = () => {
    setState({ status: 'loading', stats: null })
    load()
  }

  useEffect(() => {
    load()
  }, [])

  if (state.status === 'loading') return <Skeleton variant="card" lines={3} />
  if (state.status === 'error') {
    return (
      <RetryBanner onRetry={retry}>Could not load the statistics.</RetryBanner>
    )
  }

  const { stats } = state
  return (
    <Stack gap={8}>
      <Section title="Statistics" headingLevel={2}>
        <DescriptionList
          columns={3}
          items={[
            { term: 'Active users, 24 hours', value: stats.active_users_24h },
            { term: 'Active users, 7 days', value: stats.active_users_7d },
            { term: 'Users', value: stats.users }
          ]}
        />
        <SignupChart days={stats.signups_by_day.slice(-7)} />
        <DescriptionList columns={2} items={TOTALS.map(([key, term]) => ({ term, value: stats[key] }))} />
      </Section>
      {stats.recent_operations?.length > 0 && (
        <Section title="Recent operations">
          <Card padding="none">
            <List>
              {stats.recent_operations.map((operation, index) => (
                <ListItem key={`${operation.at}-${index}`} title={operation.name} meta={operationMeta(operation)}>
                  {operation.detail}
                </ListItem>
              ))}
            </List>
          </Card>
        </Section>
      )}
      <Section title="Signups per day" headingLevel={2}>
        <Table caption="Signups in the last 30 days" columns={SIGNUP_COLUMNS} rows={[...stats.signups_by_day].reverse()} />
      </Section>
    </Stack>
  )
}
