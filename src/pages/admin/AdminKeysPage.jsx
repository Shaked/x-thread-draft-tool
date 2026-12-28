import { useEffect, useState } from 'react'
import Banner from '../../ui/Banner'
import Button from '../../ui/Button'
import DescriptionList from '../../ui/DescriptionList'
import RetryBanner from '../../ui/RetryBanner'
import Section from '../../ui/Section'
import Skeleton from '../../ui/Skeleton'
import Stack from '../../ui/Stack'
import { adminApi } from '../../utils/api'
import EncryptionOverview from './EncryptionOverview'
import EncryptJobSection from './EncryptJobSection'

const byMaster = (counts) => {
  const entries = Object.entries(counts ?? {}).sort(([a], [b]) => Number(a) - Number(b))
  return entries.length ? entries.map(([no, n]) => `master ${no}: ${n}`).join(', ') : 'none'
}

const lastRun = (run) => {
  if (!run) return 'never'
  const d = run.details ?? {}
  const what = run.outcome === 'done' ? `done, ${d.rewrapped ?? 0} re-wrapped` : `stopped (${d.failed ?? 'failed'}), ${d.rewrapped ?? 0} re-wrapped`
  return `${new Date(run.created_at).toISOString().replace('T', ' ').slice(0, 16)} UTC: ${what}`
}

export default function AdminKeysPage() {
  const [status, setStatus] = useState({ state: 'loading' })
  const [check, setCheck] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  const load = () =>
    adminApi
      .dataKeys()
      .then((keys) => setStatus({ state: 'ready', keys }))
      .catch(() => setStatus({ state: 'error' }))

  useEffect(() => {
    load()
  }, [])

  const run = (dryRun) => {
    setBusy(true)
    setMessage(null)
    adminApi
      .rewrapKeys(dryRun)
      .then((answer) => {
        if (dryRun) setCheck(answer)
        else {
          setCheck(null)
          setMessage({ tone: 'success', text: `Re-wrapped ${answer.rewrapped} user keys. No draft was changed.` })
        }
        return load()
      })
      .catch((err) => setMessage({ tone: 'danger', text: err.message || 'The re-wrap did not answer.' }))
      .finally(() => setBusy(false))
  }

  if (status.state === 'loading') return <Skeleton variant="card" lines={4} />
  if (status.state === 'error') return <RetryBanner onRetry={() => { setStatus({ state: 'loading' }); load() }}>Could not load the encryption key status.</RetryBanner>

  const keys = status.keys
  const set = keys.masters_set ?? []
  const active = set.length ? Math.max(...set.map((m) => m.master_no)) : null
  return (
    <Stack gap={8}>
      <Section title="Status" headingLevel={2} description="Draft text is sealed with one key per user; each user key is wrapped by a master key from the server settings.">
        <DescriptionList
          items={[
            { term: 'Sealing', value: keys.sealing },
            { term: 'Master keys set', value: set.length ? set.map((m) => `${m.master_no} (fingerprint ${m.fingerprint})`).join(', ') : 'none' },
            { term: 'Active master', value: active === null ? 'none' : String(active) },
            { term: 'User keys', value: byMaster(keys.user_keys_by_master) },
            { term: 'Last re-wrap', value: lastRun(keys.last_rewrap) }
          ]}
        />
      </Section>
      {(keys.removable_masters ?? []).length > 0 && (
        <Banner tone="info" role="status">
          {keys.removable_masters.join(', ')} wraps no user key now, so you can remove it from the server settings. Keep its value in your password manager for 35 days.
        </Banner>
      )}
      <Section title="Re-wrap user keys" headingLevel={2} description="After you add a new master key and deploy, this wraps every user key under the newest master. Draft text is not touched. Check first, then re-wrap.">
        <Stack gap={4}>
          {message && <Banner tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>{message.text}</Banner>}
          {check && (
            <Banner tone="info" role="status">
              {check.to_rewrap} user keys would move to master {check.active_master}.
              {Object.keys(check.no_master_set ?? {}).length > 0 && ` Keys under a master that is not set (${byMaster(check.no_master_set)}) cannot be re-wrapped.`}
            </Banner>
          )}
          <div>
            {check && check.to_rewrap > 0 ? (
              <Button variant="primary" loading={busy} onClick={() => run(false)}>Re-wrap {check.to_rewrap} user keys</Button>
            ) : (
              <Button loading={busy} onClick={() => run(true)} disabledReason={active === null ? 'No master key is set.' : undefined}>Check what would move</Button>
            )}
          </div>
        </Stack>
      </Section>
      <EncryptJobSection />
      <EncryptionOverview />
    </Stack>
  )
}
