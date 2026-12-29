import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import ReadingPage from '../components/ReadingPage'
import Badge from '../ui/Badge'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import DeleteButton from '../ui/DeleteButton'
import Field from '../ui/Field'
import Inline from '../ui/Inline'
import Input from '../ui/Input'
import { List, ListItem } from '../ui/List'
import Section from '../ui/Section'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'
import { botHooksApi } from '../utils/api'
import { hasMarkHooks } from '../utils/currentUser'

const URL_PATTERN = /^https:\/\/api2\.cursor\.sh\/automations\/webhook\/[A-Za-z0-9_-]+$/
const DRAFT_PATH = /^\/draft\/[0-9a-f-]{36}$/i

function BotForm({ hook, busy, save, cancel }) {
  const [label, setLabel] = useState(hook?.label ?? '')
  const [url, setUrl] = useState(hook?.url ?? '')
  const [senderKey, setSenderKey] = useState('')
  const [makeDefault, setDefault] = useState(false)
  const keyNeeded = !hook || hook.url !== url.trim()
  const urlError = url && !URL_PATTERN.test(url.trim()) ? 'Use the HTTPS URL from your Grok Bot routine.' : undefined
  const keyError = senderKey && /\s/.test(senderKey) ? 'The sender key cannot contain spaces.' : undefined
  const invalid = !label.trim() || !url.trim() || Boolean(urlError || keyError) || (keyNeeded && !senderKey)

  function submit(event) {
    event.preventDefault()
    if (invalid || busy) return
    save({
      label: label.trim(), url: url.trim(),
      ...(senderKey && { sender_key: senderKey }),
      ...(makeDefault && { is_default: true })
    })
    setSenderKey('')
  }

  return (
    <form onSubmit={submit}>
      <Stack gap={3}>
        <Field label="Bot label"><Input value={label} onChange={setLabel} maxLength={40} disabled={busy} /></Field>
        <Field label="Webhook URL" error={urlError}><Input value={url} onChange={setUrl} type="url" dir="ltr" autoComplete="off" disabled={busy} /></Field>
        <Field label="Sender key" error={keyError} help={keyNeeded ? undefined : 'Enter a new key to replace the saved key.'}>
          <Input type="password" value={senderKey} onChange={setSenderKey} dir="ltr" autoComplete="new-password" maxLength={4096} disabled={busy} />
        </Field>
        {!hook?.is_default && <Checkbox checked={makeDefault} onChange={setDefault} disabled={busy}>Make default</Checkbox>}
        <Inline>
          <Button type="submit" variant="primary" disabled={invalid && !busy} loading={busy}>{hook ? 'Save bot' : 'Add bot'}</Button>
          <Button onClick={cancel} disabled={busy}>Cancel</Button>
        </Inline>
      </Stack>
    </form>
  )
}

function SavedBots({ hooks, enabled, busy, editing, edit, form, remove }) {
  if (hooks.length === 0) return <p>No bots saved.</p>
  return (
    <List>
      {hooks.map(hook => (
        <ListItem key={hook.id} title={hook.label} badge={hook.is_default ? <Badge tone="accent">Default</Badge> : null} actions={
          <>
            {enabled && <Button size="sm" onClick={() => edit(hook)} disabled={busy} ariaLabel={`Edit ${hook.label}`}>Edit</Button>}
            <DeleteButton label={`Delete ${hook.label}`} confirm={{ title: 'Delete this bot?', body: 'This removes the saved webhook and sender key.', confirmLabel: 'Delete bot' }}
              disabledReason={busy ? 'Saving changes' : undefined} onConfirm={() => remove(hook.id)} />
          </>
        }>
          {editing?.id === hook.id && form}
        </ListItem>
      ))}
    </List>
  )
}

export default function BotHooksPage({ user }) {
  const [params] = useSearchParams()
  const returnTo = params.get('return') ?? ''
  const back = DRAFT_PATH.test(returnTo) ? { to: returnTo, label: 'Back to draft' } : undefined
  const enabled = hasMarkHooks(user)
  const [hooks, setHooks] = useState(null)
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (user.view_as) return
    const controller = new AbortController()
    botHooksApi.list(controller.signal).then(setHooks, () => {
      if (!controller.signal.aborted) setError('Could not load your bots.')
    })
    return () => controller.abort()
  }, [user.id, user.view_as])

  async function change(action) {
    if (busy) return false
    setBusy(true)
    setError('')
    try {
      const result = await action()
      setHooks(current => result.removed ? current.filter(hook => hook.id !== result.removed) : withSaved(current, result))
      setEditing(null)
      return true
    } catch {
      setError('Could not save the change. Try again.')
      return false
    } finally {
      setBusy(false)
    }
  }

  const form = enabled && editing !== null && (
    <BotForm key={editing.id ?? 'new'} hook={editing.id ? editing : null} busy={busy}
      save={body => change(() => editing.id ? botHooksApi.change(editing.id, body) : botHooksApi.add(body))}
      cancel={() => setEditing(null)} />
  )

  return (
    <ReadingPage title="Grok Bots" back={back}>
      <Section title="Saved bots" description="Connect a bot routine to send it marked drafts.">
        {user.view_as && <p>Bot settings are unavailable while viewing as another user.</p>}
        {!user.view_as && !enabled && <p>You can remove saved bots while Go is off.</p>}
        {error && <Banner tone="danger" role="alert">{error}</Banner>}
        {!user.view_as && hooks === null && !error && <Skeleton variant="row" lines={2} />}
        {hooks && <SavedBots {...{ hooks, enabled, busy, editing, form }} edit={setEditing} remove={id => change(() => botHooksApi.remove(id))} />}
        {editing && !editing.id && form}
        {enabled && !editing && hooks && <Inline><Button variant="primary" onClick={() => setEditing({})} disabled={busy}>New bot</Button></Inline>}
      </Section>
    </ReadingPage>
  )
}

function withSaved(hooks, saved) {
  const updated = hooks.map(hook => {
    if (hook.id === saved.id) return saved
    return saved.is_default && hook.is_default ? { ...hook, is_default: false } : hook
  })
  return updated.some(hook => hook.id === saved.id) ? updated : [...updated, saved]
}
