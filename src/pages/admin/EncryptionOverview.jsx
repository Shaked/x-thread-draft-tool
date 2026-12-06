import { useEffect, useState } from 'react'
import ConfirmLoginDialog from '../../components/admin/ConfirmLoginDialog'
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
  { key: 'with_backup', label: 'Plain copy' },
  { key: 'restored_backup', label: 'Restored plain copy' },
  { key: 'locked_with_backup', label: 'Plain copy of locked' }
]
const USER_COLUMNS = [
  { key: 'login', label: 'User' },
  { key: 'mode', label: 'Mode' },
  { key: 'encrypted', label: 'Encrypted' },
  { key: 'plain', label: 'Plain' },
  { key: 'with_backup', label: 'Plain copy' },
  { key: 'restored_backup', label: 'Restored plain copy' },
  { key: 'locked_with_backup', label: 'Plain copy of locked' }
]

// Encryption at rest for every account (#764): the same as GET /api/admin/encryption and the admin_encryption_stats tool, and the
// per-account mode (POST /api/admin/users/:id/encryption, admin_set_user_encryption). Counts only; never text, a key or a copy.
export default function EncryptionOverview() {
  const [state, setState] = useState({ state: 'loading' })
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(null) // the id of the user being saved
  const [pending, setPending] = useState(null) // { user, value }: waiting for the typed login
  const [dialogError, setDialogError] = useState(null)

  const load = () => adminApi.encryptionStats().then((stats) => setState({ state: 'ready', stats }), () => setState({ state: 'error' }))
  useEffect(() => {
    load()
  }, [])

  // The select only opens the confirmation; the change goes out from its confirm button, with the typed login.
  const choose = (user, value) => {
    if (value === user.mode) return
    setMessage(null)
    setDialogError(null)
    setPending({ user, value })
  }

  const confirm = (typed) => {
    const { user, value } = pending
    setBusy(user.id)
    setDialogError(null)
    adminApi
      .setUserEncryption(user.id, value, typed)
      .then(() => {
        setPending(null)
        setMessage({ tone: 'success', text: `${user.login}: ${ENCRYPTION_MODE_LABELS[value]}.` })
        load()
      })
      .catch((err) => setDialogError(err.message || 'The change was not saved.'))
      .finally(() => setBusy(null))
  }

  if (state.state === 'loading') return <Skeleton variant="card" lines={4} />
  if (state.state === 'error') {
    return (
      <Banner tone="danger" role="alert" actions={<Button variant="secondary" size="sm" icon="sync" onClick={() => { setState({ state: 'loading' }); load() }}>Try again</Button>}>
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
    with_backup: user.total.with_backup,
    restored_backup: user.total.restored_backup,
    locked_with_backup: user.total.locked_with_backup
  }))
  return (
    <Section
      title="Encryption of stored drafts"
      headingLevel={2}
      description={`Accounts on shadow: ${stats.modes.shadow}, no: ${stats.modes.no}, yes: ${stats.modes.yes}. Counts only. Locked drafts are counted only for a plain copy kept from before they were locked.`}
    >
      <Stack gap={4}>
        {message && <Banner tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>{message.text}</Banner>}
        <Table caption="All accounts" columns={COLUMNS} rows={tableRows} />
        <Table caption="Per account" columns={USER_COLUMNS} rows={userRows} rowKey={(row) => row.id} />
        {stats.users_truncated && <Banner tone="info" role="status">Only the first {stats.users.length} accounts are listed. The totals above count every account.</Banner>}
        <Banner tone="warning" role="none">Delete the plain copy: the next encryption run, or locking a draft, deletes the plain copy of that account&apos;s drafts for good. Every change asks you to type the login.</Banner>
      </Stack>
      {pending && (
        <ConfirmLoginDialog
          title={`Set ${pending.user.login} to "${ENCRYPTION_MODE_LABELS[pending.value]}"?`}
          description={
            pending.value === 'yes'
              ? `User id ${pending.user.id}. The next encryption run, or locking a draft, deletes the plain copy of this account's drafts for good. You cannot restore them from it.`
              : `User id ${pending.user.id}. This changes what the encryption run does with the plain copy of this account's old drafts. Nothing is deleted by this change.`
          }
          user={pending.user}
          confirmLabel="Save"
          tone={pending.value === 'yes' ? 'danger' : 'primary'}
          busy={busy === pending.user.id}
          error={dialogError}
          onConfirm={confirm}
          onClose={() => setPending(null)}
        />
      )}
    </Section>
  )
}
