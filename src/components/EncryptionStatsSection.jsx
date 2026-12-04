import { useEffect, useState } from 'react'
import Banner from '../ui/Banner'
import DescriptionList from '../ui/DescriptionList'
import Section from '../ui/Section'
import Skeleton from '../ui/Skeleton'
import { encryptionApi } from '../utils/api'
import { ENCRYPTION_MODE_LABELS } from '../utils/encryptionModes'

// How your own drafts are stored (#764): counts only, never text. The mode is set by the admin of this app, not here.
export default function EncryptionStatsSection() {
  const [state, setState] = useState({ state: 'loading' })
  useEffect(() => {
    let live = true
    encryptionApi.stats().then(
      (stats) => { if (live) setState({ state: 'ready', stats }) },
      () => { if (live) setState({ state: 'error' }) }
    )
    return () => { live = false }
  }, [])

  if (state.state === 'loading') return <Skeleton variant="card" lines={3} />
  if (state.state === 'error') return <Banner tone="danger" role="alert">Could not load how your drafts are stored.</Banner>
  const { mode, total } = state.stats
  const old = total.older > 0 ? ` (${total.older} with an older key)` : ''
  return (
    <Section title="How your drafts are stored" description="Draft text is encrypted on our server with a key of your own. These are counts of stored entries (drafts, their history and post versions); the text is never shown here. Locked drafts are counted only for a plain copy kept from before they were locked.">
      <DescriptionList
        items={[
          { term: 'Encrypted', value: `${total.current + total.older}${old}` },
          { term: 'Plain', value: String(total.plain) },
          { term: 'With a plain copy kept', value: String(total.with_backup) },
          { term: 'Restored plain copy kept', value: String(total.restored_backup) },
          { term: 'Locked drafts with a plain copy kept', value: String(total.locked_with_backup) },
          { term: 'Plain copy of old drafts', value: ENCRYPTION_MODE_LABELS[mode] ?? mode }
        ]}
      />
    </Section>
  )
}
