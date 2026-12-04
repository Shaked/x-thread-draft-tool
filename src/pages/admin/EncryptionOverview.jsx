import { useEffect, useState } from 'react'
import Banner from '../../ui/Banner'
import Button from '../../ui/Button'
import Section from '../../ui/Section'
import Select from '../../ui/Select'
import Skeleton from '../../ui/Skeleton'
import Stack from '../../ui/Stack'
import Table from '../../ui/Table'
import { adminApi } from '../../utils/api'
import { ENCRYPTION_MODES, ENCRYPTION_MODE_LABELS } from '../../utils/encryptionModes'

const TABLE_NAMES = { drafts: 'Drafts', draft_revisions: 'Revision titles', draft_post_versions: 'Post versions' }
const COLUMNS = [
  { key: 'name', label: 'Entries' },
  { key: 'rows', label: 'Total' },
  { key: 'current', label: 'Current key' },
  { key: 'older', label: 'Older key' },
  { key: 'plain', label: 'Plain' },
  { key: 'with_backup', label: 'Plain copy' }
]
const USER_COLUMNS = [
  { key: 'login', label: 'User' },
  { key: 'mode', label: 'Mode' },
  { key: 'encrypted', label: 'Encrypted' },
  { key: 'plain', label: 'Plain' },
  { key: 'with_backup', label: 'Plain copy' }
]

// Encryption at rest for every account (#764): the same as GET /api/admin/encryption and the admin_encryption_stats tool, and the
// per-account mode (POST /api/admin/users/:id/encryption, admin_set_user_encryption). Counts only; never text, a key or a copy.
export default function EncryptionOverview() {
  const [state, setState] = useState({ state: 'loading' })
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(null) // the id of the user being saved

  const load = () => adminApi.encryptionStats().then((stats) => setState({ state: 'ready', stats }), () => setState({ state: 'error' }))
  useEffect(() => {
    load()
  }, [])

  const choose = (user, value) => {
    setBusy(user.id)
    setMessage(null)
    adminApi
      .setUserEncryption(user.id, value)
      .then(() => setMessage({ tone: 'success', text: `${user.login}: ${ENCRYPTION_MODE_LABELS[value]}.` }))
      .catch((err) => setMessage({ tone: 'danger', text: err.message || 'The change was not saved.' }))
      .finally(() => {
        setBusy(null)
        load()
      })
  }

  if (state.state === 'loading') return <Skeleton variant="card" lines={4} />
  if (state.state === 'error') {
    return (
      <Banner tone="danger" role="alert" actions={<Button variant="secondary" size="sm" onClick={() => { setState({ state: 'loading' }); load() }}>Try again</Button>}>
        Could not load the encryption statistics.
      </Banner>
    )
  }
  const { stats } = state
  const rowOf = (name, counts) => ({ name, ...counts })
  const tableRows = [...Object.entries(TABLE_NAMES).map(([key, label]) => rowOf(label, stats.tables[key])), rowOf('All', stats.total)]
  const userRows = stats.users.map((user) => ({
    id: user.id,
    login: user.login,
    mode: <Select value={user.mode} disabled={busy === user.id} onChange={(value) => choose(user, value)} options={ENCRYPTION_MODES.map((value) => ({ value, label: ENCRYPTION_MODE_LABELS[value] }))} />,
    encrypted: user.total.current + user.total.older,
    plain: user.total.plain,
    with_backup: user.total.with_backup
  }))
  return (
    <Section
      title="Encryption of stored drafts"
      headingLevel={2}
      description={`Accounts on shadow: ${stats.modes.shadow}, no: ${stats.modes.no}, yes: ${stats.modes.yes}. Counts only; locked drafts are not counted.`}
    >
      <Stack gap={4}>
        {message && <Banner tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>{message.text}</Banner>}
        <Table caption="All accounts" columns={COLUMNS} rows={tableRows} />
        <Table caption="Per account" columns={USER_COLUMNS} rows={userRows} rowKey={(row) => row.id} />
        {stats.users_truncated && <Banner tone="info" role="status">Only the first {stats.users.length} accounts are listed. The totals above count every account.</Banner>}
        <Banner tone="warning" role="none">Delete the plain copy: the next encryption run deletes the plain copy of that account&apos;s old drafts for good.</Banner>
      </Stack>
    </Section>
  )
}
