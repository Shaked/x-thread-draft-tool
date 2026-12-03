import { useEffect, useState } from 'react'
import { keysApi } from '../utils/api'
import { unlock } from '../utils/privateKeys'
import { setUnlocked } from '../utils/privateKeySession'
import { useCurrentUser } from '../utils/currentUser'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Field from '../ui/Field'
import Input from '../ui/Input'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'

/** The fixed message for an unlock that failed. Never the exception or server text. */
export const unlockMessage = (err, secret) => {
  if (err?.code === 'KEY_MISMATCH') return 'Your key on our server was changed. Nothing was saved.'
  if (err?.code === 'UNLOCK_FAILED') return `That ${secret} did not open your key.`
  if (err?.code === 'BAD_RECOVERY_CODE') return 'That recovery code does not look right.'
  if (err?.code === 'BAD_RECORD') return 'The key data on our server is damaged. Nothing was saved.'
  return 'Something went wrong. Nothing was saved.'
}

/**
 * #398: a locked draft opened in a tab with no unlocked key. It shows no title, no text and no ciphertext: only a form for
 * the passphrase or the recovery code. The key stays in this tab's memory (privateKeySession), as on the settings page.
 */
export default function UnlockDraft() {
  const user = useCurrentUser()
  const [record, setRecord] = useState(undefined) // undefined: loading; null: no key on this account
  const [loadFailed, setLoadFailed] = useState(false)
  const [useCode, setUseCode] = useState(false)
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let live = true
    keysApi.get().then((found) => live && setRecord(found), () => live && setLoadFailed(true))
    return () => { live = false }
  }, [])

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const given = useCode ? { recoveryCode: secret } : { passphrase: secret }
      setUnlocked(await unlock({ record, userId: user?.id, ...given }))
    } catch (err) {
      setError(unlockMessage(err, useCode ? 'recovery code' : 'passphrase'))
      setBusy(false)
    }
  }

  const toggle = () => {
    setUseCode(!useCode)
    setSecret('')
    setError(null)
  }

  const body = () => {
    if (loadFailed) return <Banner tone="danger" role="alert">Could not load your key. Reload the page to try again.</Banner>
    if (record === undefined) return <Skeleton variant="row" lines={2} />
    if (record === null) return <Banner tone="danger" role="alert">This account has no key for private drafts, so this draft cannot be opened here.</Banner>
    return (
      <form onSubmit={submit}>
        <Stack gap={4}>
          {useCode ? (
            <Field label="Recovery code" help="24 letters and digits, in groups of 4.">
              <Input value={secret} onChange={setSecret} dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="off" />
            </Field>
          ) : (
            <Field label="Passphrase">
              <Input type="password" value={secret} onChange={setSecret} autoComplete="current-password" />
            </Field>
          )}
          {error && <Banner tone="danger" role="alert">{error}</Banner>}
          <Button type="submit" variant="primary" loading={busy} loadingLabel="Unlocking…">Unlock</Button>
          <Button variant="ghost" onClick={toggle}>{useCode ? 'Use my passphrase' : 'Use my recovery code'}</Button>
        </Stack>
      </form>
    )
  }

  return (
    <Page width="narrow">
      <PageHeader
        title="This draft is locked"
        subtitle="Unlock your key to open it. Your passphrase stays in this browser; the key is forgotten when you close this tab."
        back={{ to: '/', label: 'Back' }}
      />
      {body()}
    </Page>
  )
}
