import { useLayoutEffect, useRef, useState } from 'react'
import { markersApi } from '../utils/api'
import { markKindOf, MARKER_SEEDS } from '../utils/markKinds'
import { nextColor, normalizeColor } from '../utils/markerColors'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import Field from '../ui/Field'
import Input from '../ui/Input'
import Inline from '../ui/Inline'
import MarkerColor from '../ui/MarkerColor'
import Stack from '../ui/Stack'
import Textarea from '../ui/Textarea'
import './MarkerEditor.css'

const TARGETS = { text: 'Words', image: 'Images', embed: 'Embedded posts', post: 'Whole posts' }
export const targetWords = targets => targets.map(target => TARGETS[target]).join(', ')

function newForm(markers, initial) {
  return {
    label: initial.label ?? '',
    ask: initial.ask ?? '',
    targets: initial.targets ?? ['text'],
    color: initial.color ?? (initial.slot ? MARKER_SEEDS[initial.slot] : nextColor(markers))
  }
}

function missingField(form) {
  if (!form.label.trim()) return 'Name the marker first'
  if (!form.ask.trim()) return 'Say what the AI should do'
  if (form.ask.trim().length > 500) return 'Shorten the instruction to 500 characters. Your original note is still on the mark.'
  if (!form.targets.length) return 'Pick what it can mark'
  if (!normalizeColor(form.color)) return 'Enter a valid hex colour'
}

export async function saveMarker(form, initial, requestId) {
  const fields = { label: form.label.trim(), ask: form.ask.trim(), targets: form.targets, color: normalizeColor(form.color) }
  if (initial.id) return markersApi.change(initial.id, { ...fields, version: initial.version })
  return markersApi.add({ ...fields, slot: initial.slot, from: initial.key, request_id: requestId })
}

function Targets({ targets, setTargets }) {
  const change = (target, on) => setTargets(on ? [...targets, target] : targets.filter(id => id !== target))
  return (
    <fieldset className="marker-editor__targets">
      <legend>It can mark</legend>
      <div>
        {Object.entries(TARGETS).map(([target, label]) => (
          <Checkbox key={target} checked={targets.includes(target)} onChange={on => change(target, on)}>{label}</Checkbox>
        ))}
      </div>
    </fieldset>
  )
}

function useSaveMarker({ initial, onSaved }) {
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [retry, setRetry] = useState(null)
  const [requestId] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [made, setMade] = useState(null)
  const save = async form => {
    setBusy(true)
    setError(null)
    let marker = made
    const sent = retry ?? form
    try {
      marker ??= await saveMarker(sent, initial, requestId)
      if (!mounted.current) return
      setRetry(null)
      setMade(marker)
      await onSaved(marker)
    } catch (err) {
      if (!mounted.current) return
      const uncertain = !initial.id && !marker && (!err.status || err.status >= 500)
      setRetry(uncertain ? sent : null)
      setError(uncertain ? 'The save could not be confirmed. Retry to check the same marker.' : err.message)
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  return { busy, error, made, retry, save }
}

function MarkerFields({ markers, initial, form, set, quick, disabled }) {
  const color = <MarkerColor value={form.color} markers={markers} editing={initial.id} slot={initial.slot} sample={form.label} underline={markKindOf(initial.slot)?.underline} onChange={set('color')} />
  return (
    <fieldset className="marker-editor__fields" disabled={disabled}>
      <Field label="Name">
        <Input value={form.label} maxLength={40} onChange={set('label')} />
      </Field>
      {quick && color}
      <Field label="What the AI should do">
        <Textarea value={form.ask} maxLength={500} onChange={set('ask')} />
      </Field>
      {!quick && color}
      {quick || initial.slot ? <p className="marker-editor__meta">{targetWords(form.targets)}</p> : <Targets targets={form.targets} setTargets={set('targets')} />}
    </fieldset>
  )
}

export default function MarkerEditor({ markers, initial = {}, quick = false, reason, onSaved, onCancel, children }) {
  const [form, setForm] = useState(() => newForm(markers, initial))
  const { busy, error, made, retry, save } = useSaveMarker({ initial, onSaved })
  const set = key => value => setForm(current => ({ ...current, [key]: value }))
  const missing = made || retry ? undefined : reason ?? missingField(form)
  const submit = event => {
    event.preventDefault()
    event.stopPropagation()
    if (!missing && !busy) save(form)
  }
  const cancel = onCancel && <Button onClick={onCancel} disabled={busy}>Cancel</Button>
  return (
    <form className="marker-editor" aria-busy={busy} onSubmit={submit} aria-label={initial.slot || initial.id ? 'Edit marker' : 'New marker'}>
      <Stack gap={quick ? 2 : 3}>
        {quick && <Inline align="between"><h2>New marker</h2>{cancel}</Inline>}
        {children}
        <MarkerFields markers={markers} initial={initial} form={form} set={set} quick={quick} disabled={busy || Boolean(made || retry)} />
        {error && <Banner tone="danger" role="alert">{error}</Banner>}
        <Inline gap={2}>
          <Button type="submit" variant="primary" loading={busy} loadingLabel="Saving…" disabledReason={missing}>
            {retry ? 'Retry save' : made && error ? 'Retry applying marker' : initial.id || initial.slot ? 'Save marker' : 'Add marker'}
          </Button>
          {!quick && cancel}
        </Inline>
      </Stack>
    </form>
  )
}
