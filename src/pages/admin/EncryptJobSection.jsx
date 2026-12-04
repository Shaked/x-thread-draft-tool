import { useState } from 'react'
import Banner from '../../ui/Banner'
import Button from '../../ui/Button'
import ConfirmLoginDialog from '../../components/admin/ConfirmLoginDialog'
import DescriptionList from '../../ui/DescriptionList'
import Field from '../../ui/Field'
import Inline from '../../ui/Inline'
import Section from '../../ui/Section'
import Select from '../../ui/Select'
import Stack from '../../ui/Stack'
import { adminApi } from '../../utils/api'

// The encrypt-drafts job in the app (#771): POST /api/admin/encryption/job and the admin_encrypt_drafts tool. One click is
// one step of at most 100 drafts; "Next step" goes on from where the last one stopped. Counts only; never draft text or a key.
const MODES = [
  { value: 'dry-run', label: 'Dry run (counts only)' },
  { value: 'verify', label: 'Verify (counts only)' },
  { value: 'apply', label: 'Apply (seal)' },
  { value: 'restore-plain', label: 'Restore plain (roll back)' }
]
const BATCHES = [1, 10, 100].map((n) => ({ value: String(n), label: `${n} drafts` }))
const WRITES = ['apply', 'restore-plain']
const COUNT_KEYS = ['rows', 'plain', 'current', 'older', 'unreadable', 'skipped_rows', 'blocked_rows', 'backups_cleared', 'restored', 'opened_ok', 'failed_to_open', 'backup_differs']

// Plain copies of locked drafts of `yes` accounts that an apply deletes for good (dry run only).
const lockedLine = (counts) => Object.entries(counts ?? {}).map(([table, n]) => `${table} ${n}`).join(', ')

const countsLine = (counts) =>
  COUNT_KEYS.filter((key) => counts[key] !== undefined).map((key) => `${key.replace(/_/g, ' ')} ${counts[key]}`).join(', ')

export default function EncryptJobSection() {
  const [mode, setMode] = useState('dry-run')
  const [batch, setBatch] = useState('100')
  const [offset, setOffset] = useState(0)
  const [answer, setAnswer] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirming, setConfirming] = useState(null) // { login } while the typed-login dialog is open

  const send = (confirmLogin) => {
    setBusy(true)
    setError(null)
    const body = { mode, batch: Number(batch), offset }
    if (confirmLogin !== undefined) body.confirm_login = confirmLogin
    return adminApi
      .encryptDraftsStep(body)
      .then((report) => {
        setAnswer(report)
        setOffset(report.next_offset)
        setConfirming(null)
      })
      .catch((err) => setError(err.message || 'The job did not answer.'))
      .finally(() => setBusy(false))
  }

  const start = () => {
    if (!WRITES.includes(mode)) return send()
    setError(null)
    return adminApi
      .adminLogin()
      .then((login) => setConfirming({ login }))
      .catch((err) => setError(err.message || 'Could not read your login.'))
  }

  const pick = (value) => {
    setMode(value)
    setOffset(0)
    setAnswer(null)
  }

  return (
    <Section
      title="Encrypt existing drafts"
      headingLevel={2}
      description="Runs the encrypt-drafts job here, with the master keys of this deployment. One step reads at most 100 drafts. Start with a dry run, then apply a small step, verify, apply the rest, verify again."
    >
      <Stack gap={4}>
        <Inline gap={3}>
          <Field label="Mode">
            <Select value={mode} onChange={pick} options={MODES} disabled={busy} />
          </Field>
          <Field label="Step size">
            <Select value={batch} onChange={setBatch} options={BATCHES} disabled={busy} />
          </Field>
        </Inline>
        {!confirming && error && <Banner tone="danger" role="alert">{error}</Banner>}
        {answer && (
          <Banner tone={answer.stopped ? 'danger' : 'info'} role="status">
            {answer.stopped
              ? `Stopped: ${answer.stopped}`
              : answer.work_left
                ? `Drafts ${answer.offset} to ${answer.next_offset} of ${answer.unlocked_drafts} done. Work is left: run the next step.`
                : `Done: all ${answer.unlocked_drafts} unlocked drafts were read.`}
          </Banner>
        )}
        {answer && (
          <DescriptionList
            items={[
              ...Object.entries(answer.tables ?? {}).map(([table, counts]) => ({ term: table, value: countsLine(counts) })),
              ...(answer.locked_backups_to_clear ? [{ term: 'Locked-draft plain copies an apply deletes', value: lockedLine(answer.locked_backups_to_clear) }] : []),
              ...(answer.locked_backups_total ? [{ term: 'Locked-draft plain copies in all', value: lockedLine(answer.locked_backups_total) }] : [])
            ]}
          />
        )}
        <div>
          <Button variant={WRITES.includes(mode) ? 'danger' : 'primary'} loading={busy && !confirming} onClick={start}>
            {offset > 0 ? `Next step from draft ${offset}` : 'Run the first step'}
          </Button>
        </div>
      </Stack>
      {confirming && (
        <ConfirmLoginDialog
          title={mode === 'apply' ? 'Seal drafts with the server keys?' : 'Write the plain backups back?'}
          description={`One step of up to ${batch} drafts, from draft ${offset}. Each call is audited with counts only.`}
          user={confirming}
          confirmLabel={mode === 'apply' ? 'Apply this step' : 'Restore this step'}
          busy={busy}
          error={error}
          onConfirm={send}
          onClose={() => { setConfirming(null); setError(null) }}
        />
      )}
    </Section>
  )
}
