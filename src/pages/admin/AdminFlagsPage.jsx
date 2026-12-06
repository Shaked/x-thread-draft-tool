import { useEffect, useState } from 'react'
import Banner from '../../ui/Banner'
import Button from '../../ui/Button'
import SegmentedControl from '../../ui/SegmentedControl'
import Section from '../../ui/Section'
import Skeleton from '../../ui/Skeleton'
import Stack from '../../ui/Stack'
import { useToast } from '../../ui/Toast'
import { adminApi } from '../../utils/api'
import { setKit, setSkin } from '../../utils/skin'

// The purple look is the default for everyone; this page is the admin's own switch to try Rare UI (#406). Other users always get purple.
const LOOKS = [
  { value: 'default', label: 'Purple (everyone)' },
  { value: 'rare', label: 'Rare UI (only you)' }
]

const KITS = [
  { value: 'default', label: 'Plain components (everyone)' },
  { value: 'rare', label: 'Rare UI components (only you)' }
]

// What the encryption flag does with this account's old drafts (the job `scripts/encrypt-drafts.mjs`, #391). The words of each value
// are here; the allowed values, the default and the meaning come from the server.
const ENCRYPTION_LABELS = { shadow: 'Keep a copy and check it (default)', no: 'Skip my old drafts', yes: 'Delete the plain copy' }

// The value this account has, else the server's default for the flag (the purple look).
const valueOf = (flags, name) => {
  const flag = flags.find((item) => item.name === name)
  return flag?.value ?? flag?.default ?? 'default'
}

// Feature flags of the admin's account (#483), the same as GET and POST /api/admin/flags and the admin_list_flags and
// admin_set_flag tools. The choice is saved on the account and copied to this device, so the look paints before the app loads.
export default function AdminFlagsPage() {
  const [state, setState] = useState({ status: 'loading', flags: [] })
  const [failed, setFailed] = useState('')
  const toast = useToast()

  const load = () =>
    adminApi
      .flags()
      .then((flags) => {
        // The account is the source of truth: another browser or the MCP tool may have changed a flag since this app started.
        setSkin(valueOf(flags, 'look'))
        setKit(valueOf(flags, 'components'))
        setState({ status: 'ready', flags })
      })
      .catch(() => setState({ status: 'error', flags: [] }))

  useEffect(() => {
    load()
  }, [])

  const choose = (name, apply) => (value) => {
    setFailed('')
    adminApi
      .setFlag(name, value)
      .then((flags) => {
        apply(valueOf(flags, name))
        setState({ status: 'ready', flags })
        toast({ message: 'Flag saved.' })
      })
      .catch((err) => setFailed(err.code === 'sign_in_cancelled' ? err.message : `Could not save the flag (${err.message || 'no answer'}). Nothing changed.`))
  }

  if (state.status === 'loading') return <Skeleton variant="card" lines={3} />
  if (state.status === 'error') {
    return (
      <Banner
        tone="danger"
        role="alert"
        actions={
          <Button variant="secondary" size="sm" icon="sync" onClick={() => { setState({ status: 'loading', flags: [] }); load() }}>
            Try again
          </Button>
        }
      >
        Could not load the feature flags.
      </Banner>
    )
  }

  return (
    <Stack gap={8}>
      {failed && <Banner tone="danger" role="alert">{failed}</Banner>}
      <Section title="Look" headingLevel={2} description="Colours, corner radius, shadows and motion for every page and component. Everyone else always sees the purple look; Rare UI is only for your account.">
        <SegmentedControl legend="Look" value={valueOf(state.flags, 'look')} options={LOOKS} onChange={choose('look', setSkin)} />
      </Section>
      <Section title="Components" headingLevel={2} description="The real Rare UI components for the theme choice in the menu, Delete draft in the list, the character count and the toast. Everyone else always sees the plain components; the Rare UI ones are only for your account. They take the colours of the look above.">
        <Stack gap={4}>
          <SegmentedControl legend="Components" value={valueOf(state.flags, 'components')} options={KITS} onChange={choose('components', setKit)} />
          <Banner tone="info" role="none">
            <p>
              The Rare UI look is inspired by the{' '}
              <a href="https://rareui.com" target="_blank" rel="noreferrer">
                Rare UI
              </a>{' '}
              project, and the Rare UI components are copied from it under its licence (MIT with Commons Clause and
              attribution); this link is the credit. Light, dark and Hebrew right-to-left layouts work with every choice.
            </p>
          </Banner>
        </Stack>
      </Section>
      <EncryptionSection flag={state.flags.find((item) => item.name === 'encryption')} onChoose={choose('encryption', () => {})} />
    </Stack>
  )
}

function EncryptionSection({ flag, onChoose }) {
  if (!flag) return null
  const options = flag.values.map((value) => ({ value, label: ENCRYPTION_LABELS[value] ?? value }))
  return (
    <Section title="Old drafts" headingLevel={2} description={flag.meaning}>
      <Stack gap={4}>
        <SegmentedControl legend="Old drafts" value={flag.value ?? flag.default} options={options} onChange={onChoose} />
        {flag.value === 'yes' && <Banner tone="info" role="none">The next encryption run deletes the plain copy of your old drafts, and you cannot restore them from it.</Banner>}
      </Stack>
    </Section>
  )
}
