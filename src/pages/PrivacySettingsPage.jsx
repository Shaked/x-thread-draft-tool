import { useEffect, useState, useSyncExternalStore } from 'react'
import { keysApi } from '../utils/api'
import {
  changePassphrase, checkPassphrase, generatePassphrase, keyProof, makeKeys, recoverWithCode, unlock
} from '../utils/privateKeys'
import { getUnlocked, lock, setUnlocked, subscribe } from '../utils/privateKeySession'
import { useCurrentUser } from '../utils/currentUser'
import { useViewAs, useViewAsReason } from '../utils/viewAs'
import Badge from '../ui/Badge'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import CodeBlock from '../ui/CodeBlock'
import Field from '../ui/Field'
import Input from '../ui/Input'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Section from '../ui/Section'
import SegmentedControl from '../ui/SegmentedControl'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'

// Private drafts, step 1 (#393). Everything secret happens here in the browser (src/utils/privateKeys.js); the server gets
// the public key and two wraps it cannot open. Turning this on locks nothing yet: locking drafts comes with #394.
// Messages are fixed strings chosen from an error code. No exception text and no server text is ever shown.

const WEAK = {
  too_short: 'Use at least 16 characters.',
  too_repetitive: 'Use more different characters.',
  common: 'That passphrase is too common. Pick another one.'
}

const unlockMessage = (err, secret) => {
  if (err?.code === 'KEY_MISMATCH') return 'Your key on our server was changed. Nothing was saved.'
  if (err?.code === 'UNLOCK_FAILED') return `That ${secret} did not open your key.`
  if (err?.code === 'BAD_RECOVERY_CODE') return 'That recovery code does not look right.'
  if (err?.code === 'BAD_RECORD') return 'The key data on our server is damaged. Nothing was saved.'
  return 'Something went wrong. Nothing was saved.'
}

const saveMessage = (err) =>
  err?.code === 'PROOF_FAILED'
    ? 'Your key did not open the check from our server. Nothing was saved.'
    : err?.status === 409
    ? 'A different key already exists for your account. Nothing was changed.'
    : err?.status === 403
      ? 'Our server could not check that you opened your key. Nothing was changed. Try again.'
      : 'Could not save to the server. Nothing was changed. Try again.'

// #394: replacing the wraps needs proof that this browser opened the key: the server's challenge, opened with it.
async function saveWithProof(record, privateKey, userId) {
  const { challenge } = await keysApi.challenge()
  return keysApi.put(record, await keyProof({ privateKey, challenge, userId }))
}

const sameKey = (a, b) => a?.x === b?.x && a?.y === b?.y

// A passphrase and its repeat: the error text, or null when both are fine.
async function passphraseProblem(passphrase, repeat) {
  const checked = await checkPassphrase(passphrase)
  if (!checked.ok) return WEAK[checked.reason]
  return passphrase === repeat ? null : 'The two passphrases are not the same.'
}

export default function PrivacySettingsPage() {
  const user = useCurrentUser()
  const viewing = useViewAs()
  const reason = useViewAsReason()
  const unlocked = useSyncExternalStore(subscribe, getUnlocked)
  const [record, setRecord] = useState(null) // the server's record, or null for "off"
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [mode, setMode] = useState('generated') // turn on: a suggested passphrase or a typed one
  const [suggestion, setSuggestion] = useState(() => generatePassphrase())
  const [typed, setTyped] = useState('')
  const [typedRepeat, setTypedRepeat] = useState('')
  const [pending, setPending] = useState(null) // { record, recoveryCode, privateKey, publicJwk }: made, not yet saved
  const [saved, setSaved] = useState(false)
  const [conflict, setConflict] = useState(false) // Continue got a 409: another tab or device turned this on first
  const [copyFailed, setCopyFailed] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [recovering, setRecovering] = useState(false)
  const [code, setCode] = useState('')
  const [fresh, setFresh] = useState('')
  const [freshRepeat, setFreshRepeat] = useState('')
  const [current, setCurrent] = useState('')

  useEffect(() => {
    if (viewing) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- viewing as a user: no request, the server refuses it anyway
      setLoading(false)
      return
    }
    let live = true
    keysApi.get().then(
      (found) => { if (live) { setRecord(found); setLoading(false) } },
      () => { if (live) { setLoadError(true); setLoading(false) } }
    )
    return () => { live = false }
  }, [viewing])

  const isUnlocked = Boolean(record && unlocked && sameKey(unlocked.publicJwk, record.public_key))
  const userId = user?.id

  // One place for the busy flag and the error line, so no flow forgets to clear either.
  const run = async (task) => {
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await task()
    } finally {
      setBusy(false)
    }
  }

  const clearSecrets = () => {
    setTyped(''); setTypedRepeat(''); setPassphrase(''); setCode(''); setFresh(''); setFreshRepeat(''); setCurrent('')
  }

  const turnOn = (event) => {
    event.preventDefault()
    run(async () => {
      const chosen = mode === 'generated' ? suggestion : typed
      const problem = mode === 'generated' ? null : await passphraseProblem(typed, typedRepeat)
      if (problem) { setError(problem); return }
      try {
        const made = await makeKeys({ passphrase: chosen, userId })
        setPending({ ...made, publicJwk: made.record.public_key })
        setSaved(false)
        setCopyFailed(false)
      } catch {
        setError('Could not make your key. Nothing was saved.')
      }
    })
  }

  // The record reaches the server only after the person has ticked "I saved it".
  const finishTurnOn = () => run(async () => {
    try {
      const stored = await keysApi.put(pending.record)
      setRecord(stored)
      setUnlocked({ privateKey: pending.privateKey, publicJwk: pending.publicJwk })
      setPending(null)
      setSuggestion('') // the passphrase is not kept in this page once it is set
      clearSecrets()
      setNotice('Private drafts are on. Your key is unlocked in this tab.')
    } catch (err) {
      setError(saveMessage(err))
      setConflict(err?.status === 409)
    }
  })

  // After a 409 on Continue: drop the key made here and load the one the server has.
  const startOver = () => run(async () => {
    setPending(null)
    setConflict(false)
    clearSecrets()
    try {
      setRecord(await keysApi.get())
    } catch {
      setLoadError(true)
    }
  })

  const doUnlock = (event) => {
    event.preventDefault()
    run(async () => {
      try {
        setUnlocked(await unlock({ record, passphrase, userId }))
        clearSecrets()
      } catch (err) {
        setError(unlockMessage(err, 'passphrase'))
      }
    })
  }

  const doRecover = (event) => {
    event.preventDefault()
    run(async () => {
      const problem = await passphraseProblem(fresh, freshRepeat)
      if (problem) { setError(problem); return }
      let result
      try {
        result = await recoverWithCode({ record, recoveryCode: code, newPassphrase: fresh, userId })
      } catch (err) {
        setError(unlockMessage(err, 'recovery code'))
        return
      }
      try {
        setRecord(await saveWithProof(result.record, result.privateKey, userId))
        setUnlocked({ privateKey: result.privateKey, publicJwk: result.publicJwk })
        setRecovering(false)
        clearSecrets()
        setNotice('Your new passphrase is set and your key is unlocked in this tab.')
      } catch (err) {
        setError(saveMessage(err))
      }
    })
  }

  const doChange = (event) => {
    event.preventDefault()
    run(async () => {
      const problem = await passphraseProblem(fresh, freshRepeat)
      if (problem) { setError(problem); return }
      let next
      try {
        next = await changePassphrase({ record, passphrase: current, newPassphrase: fresh, userId })
      } catch (err) {
        setError(unlockMessage(err, 'passphrase'))
        return
      }
      try {
        setRecord(await saveWithProof(next, unlocked.privateKey, userId))
        clearSecrets()
        setNotice('Your passphrase is changed.')
      } catch (err) {
        setError(saveMessage(err))
      }
    })
  }

  const body = () => {
    if (viewing) return <Banner tone="info" role="none">Viewing as {viewing.login} cannot open keys.</Banner>
    if (loading) return <Skeleton variant="row" lines={2} />
    if (loadError) return <Banner tone="danger" role="alert">Could not load your key settings. Reload the page to try again.</Banner>
    if (pending) return recoveryStep()
    if (!record) return offForm()
    return isUnlocked ? unlockedView() : lockedView()
  }

  const offForm = () => (
    <form onSubmit={turnOn}>
      <Stack gap={4}>
        <SegmentedControl
          legend="Passphrase"
          value={mode}
          onChange={setMode}
          options={[{ value: 'generated', label: 'Suggest one' }, { value: 'typed', label: 'Type my own' }]}
        />
        {mode === 'generated' ? (
          <Stack gap={3}>
            <p>Six random words. Write them down; you need them to open your private drafts on a new tab or device.</p>
            <CodeBlock code={suggestion} copyLabel="Copy passphrase" onCopyFail={() => setCopyFailed(true)} />
            {copyFailed && <p>Select the passphrase above and copy it.</p>}
            <Button size="sm" onClick={() => setSuggestion(generatePassphrase())}>New suggestion</Button>
          </Stack>
        ) : (
          <Stack gap={3}>
            <Field label="Passphrase" help="At least 16 characters, and not a common password.">
              <Input type="password" value={typed} onChange={setTyped} autoComplete="new-password" />
            </Field>
            <Field label="Repeat passphrase">
              <Input type="password" value={typedRepeat} onChange={setTypedRepeat} autoComplete="new-password" />
            </Field>
          </Stack>
        )}
        <Button type="submit" variant="primary" loading={busy} loadingLabel="Working…" disabledReason={reason}>
          Turn on private drafts
        </Button>
      </Stack>
    </form>
  )

  const recoveryStep = () => (
    <Stack gap={4}>
      <Banner tone="warning" title="Your recovery code. It is shown once.">
        <Stack gap={3}>
          <p>Save it somewhere safe, apart from your passphrase. It opens your private drafts if you forget your passphrase.</p>
          <CodeBlock code={pending.recoveryCode} copyLabel="Copy recovery code" onCopyFail={() => setCopyFailed(true)} />
          {copyFailed && <p>Select the code above and copy it.</p>}
        </Stack>
      </Banner>
      <Checkbox checked={saved} onChange={setSaved}>I saved it</Checkbox>
      <Button variant="primary" disabled={!saved} loading={busy} loadingLabel="Saving…" onClick={finishTurnOn}>
        Continue
      </Button>
      {conflict && <Button onClick={startOver}>Start over</Button>}
    </Stack>
  )

  const lockedView = () =>
    recovering ? (
      <form onSubmit={doRecover}>
        <Stack gap={4}>
          <Field label="Recovery code" help="24 letters and digits, in groups of 4.">
            <Input value={code} onChange={setCode} dir="ltr" spellCheck={false} autoComplete="off" autoCapitalize="off" />
          </Field>
          <Field label="New passphrase" help="At least 16 characters, and not a common password.">
            <Input type="password" value={fresh} onChange={setFresh} autoComplete="new-password" />
          </Field>
          <Field label="Repeat new passphrase">
            <Input type="password" value={freshRepeat} onChange={setFreshRepeat} autoComplete="new-password" />
          </Field>
          <Button type="submit" variant="primary" loading={busy} loadingLabel="Working…" disabledReason={reason}>Recover</Button>
          <Button variant="ghost" onClick={() => { setRecovering(false); setError(null) }}>Back to passphrase</Button>
        </Stack>
      </form>
    ) : (
      <form onSubmit={doUnlock}>
        <Stack gap={4}>
          <Field label="Passphrase">
            <Input type="password" value={passphrase} onChange={setPassphrase} autoComplete="current-password" />
          </Field>
          <Button type="submit" variant="primary" loading={busy} loadingLabel="Working…">Unlock</Button>
          <Button variant="ghost" onClick={() => { setRecovering(true); setError(null) }}>I forgot my passphrase</Button>
        </Stack>
      </form>
    )

  const unlockedView = () => (
    <Stack gap={6}>
      <Button onClick={lock}>Lock now</Button>
      <form onSubmit={doChange}>
        <Stack gap={4}>
          <Field label="Current passphrase">
            <Input type="password" value={current} onChange={setCurrent} autoComplete="current-password" />
          </Field>
          <Field label="New passphrase" help="At least 16 characters, and not a common password.">
            <Input type="password" value={fresh} onChange={setFresh} autoComplete="new-password" />
          </Field>
          <Field label="Repeat new passphrase">
            <Input type="password" value={freshRepeat} onChange={setFreshRepeat} autoComplete="new-password" />
          </Field>
          <Button type="submit" loading={busy} loadingLabel="Working…" disabledReason={reason}>Change passphrase</Button>
        </Stack>
      </form>
    </Stack>
  )

  const status = !record || viewing || loading ? null : isUnlocked ? <Badge tone="success">Unlocked</Badge> : <Badge tone="neutral">Locked</Badge>

  return (
    <Page width="narrow">
      <PageHeader title="Private drafts" back={{ to: '/', label: 'Back to drafts' }} />
      <Stack gap={8}>
        <Section
          title="Your key"
          description="Private drafts use a key that is made in your browser and opened only with your passphrase or your recovery code. Turning this on locks nothing yet."
          actions={status}
        >
          <Banner tone="warning" role="none">
            If you lose both your passphrase and your recovery code, nobody can open your private drafts, not even us.
          </Banner>
          {notice && <Banner tone="success" role="status">{notice}</Banner>}
          {error && <Banner tone="danger" role="alert">{error}</Banner>}
          {body()}
        </Section>
        <Section title="Good to know">
          <Stack gap={3}>
            <p>Changing your passphrase does not change your key. A copy of your key record made before the change still opens with the old passphrase.</p>
            <p>Your recovery code stays valid after you use it. If it leaks, treat your key as leaked.</p>
            <p>Your passphrase, your recovery code and your private key never leave this browser.</p>
          </Stack>
        </Section>
      </Stack>
    </Page>
  )
}
