import { useEffect, useState } from 'react'
import { markersApi } from '../utils/api'
import { setMarkers } from '../utils/customKinds'
import { useViewAsReason } from '../utils/viewAs'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Card from '../ui/Card'
import Checkbox from '../ui/Checkbox'
import DeleteButton from '../ui/DeleteButton'
import Field from '../ui/Field'
import Inline from '../ui/Inline'
import Input from '../ui/Input'
import { List, ListItem } from '../ui/List'
import Page from '../ui/Page'
import PageHeader from '../ui/PageHeader'
import Section from '../ui/Section'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'
import Textarea from '../ui/Textarea'

// The Markers page (#1148, docs/plans/mark-kinds.md section 4): mark kinds of the user's own, next to the fixed ones, and Suggest markers,
// where Jev reads the notes of past marks. Behind the flags `marks` and `mark_kinds` (App.jsx). Each change sets the editor's list too.
const TARGETS = [
  { id: 'text', label: 'Words' },
  { id: 'image', label: 'Images' },
  { id: 'embed', label: 'Embedded posts' },
  { id: 'post', label: 'Whole posts' }
]
const EMPTY = { id: null, label: '', ask: '', targets: ['text'] }
const MAX_LABEL = 40
const MAX_ASK = 500

const targetWords = (targets) => TARGETS.filter((one) => targets.includes(one.id)).map((one) => one.label).join(', ')

function MarkerForm({ form, setForm, busy, reason, onSubmit, onCancel }) {
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))
  const tick = (id, on) => setForm((current) => ({ ...current, targets: on ? [...current.targets, id] : current.targets.filter((one) => one !== id) }))
  const missing = !form.label.trim() ? 'Name the marker first' : !form.ask.trim() ? 'Say what the AI should do' : form.targets.length === 0 ? 'Pick what it can mark' : undefined
  const submit = (event) => {
    event.preventDefault()
    if (!missing && !busy) onSubmit()
  }
  return (
    <form onSubmit={submit}>
      <Stack gap={3}>
        <Field label="Name" help="Shown in mark mode and in each post's marks.">
          <Input value={form.label} maxLength={MAX_LABEL} onChange={set('label')} />
        </Field>
        <Field label="What the AI should do">
          <Textarea value={form.ask} maxLength={MAX_ASK} onChange={set('ask')} />
        </Field>
        <Section title="It can mark" headingLevel={3}>
          <Stack gap={1}>
            {TARGETS.map((one) => (
              <Checkbox key={one.id} checked={form.targets.includes(one.id)} onChange={(on) => tick(one.id, on)}>
                {one.label}
              </Checkbox>
            ))}
          </Stack>
        </Section>
        <Inline gap={2}>
          <Button type="submit" variant="primary" icon={form.id ? undefined : 'plus'} loading={busy} loadingLabel="Saving…" disabledReason={reason ?? missing}>
            {form.id ? 'Save marker' : 'Add marker'}
          </Button>
          {form.id && <Button onClick={onCancel}>Cancel</Button>}
        </Inline>
      </Stack>
    </form>
  )
}

function Suggestions({ found, adding, reason, onAdd }) {
  const used = found.kinds_used.map((one) => `${one.label} (${one.count})`).join(', ')
  return (
    <Stack gap={4}>
      <p role="status">
        Read {found.scanned === 1 ? '1 note' : `${found.scanned} notes`} of {found.marks === 1 ? '1 mark' : `${found.marks} marks`}.
        {found.scanned > 0 && ` ${found.unmatched} asked for none of these.`}
      </p>
      {used && <p>Marks you used most: {used}.</p>}
      {found.suggestions.length === 0 ? (
        <p>No marker to suggest yet. Two notes have to ask for the same thing.</p>
      ) : (
        <Card padding="none">
          <List>
            {found.suggestions.map((one) => (
              <ListItem
                key={one.key}
                title={one.label}
                meta={[`${one.matches} notes ask for this`, one.ask]}
                actions={
                  <Button size="sm" icon="plus" ariaLabel={`Add ${one.label}`} loading={adding === one.key} disabledReason={reason} onClick={() => onAdd(one)}>
                    Add
                  </Button>
                }
              >
                <Stack gap={1}>
                  {one.examples.map((note, index) => (
                    <q key={index} dir="auto">
                      {note}
                    </q>
                  ))}
                </Stack>
              </ListItem>
            ))}
          </List>
        </Card>
      )}
    </Stack>
  )
}

export default function MarkersPage() {
  const reason = useViewAsReason()
  const [markers, setList] = useState([])
  const [limit, setLimit] = useState(20)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [scan, setScan] = useState({ busy: false, found: null, error: null, adding: null })

  const show = (list) => {
    setList(list)
    setMarkers(list)
  }
  const load = async () => {
    try {
      const data = await markersApi.list()
      show(data.markers ?? [])
      setLimit(data.limit ?? 20)
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first load of the list, once on mount
  }, [])

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const body = { label: form.label.trim(), ask: form.ask.trim(), targets: form.targets }
      if (form.id) await markersApi.change(form.id, body)
      else await markersApi.add(body)
      setForm(EMPTY)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id) => {
    try {
      await markersApi.remove(id)
      if (form.id === id) setForm(EMPTY)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  const suggest = async () => {
    setScan({ busy: true, found: null, error: null, adding: null })
    try {
      setScan({ busy: false, found: await markersApi.suggest(), error: null, adding: null })
    } catch (err) {
      setScan({ busy: false, found: null, error: err.message, adding: null })
    }
  }

  const addSuggested = async (one) => {
    setScan((current) => ({ ...current, adding: one.key, error: null }))
    try {
      await markersApi.add({ label: one.label, ask: one.ask, targets: one.targets, from: one.key })
      setScan((current) => ({ ...current, adding: null, found: { ...current.found, suggestions: current.found.suggestions.filter((other) => other.key !== one.key) } }))
      await load()
    } catch (err) {
      setScan((current) => ({ ...current, adding: null, error: err.message }))
    }
  }

  const full = !form.id && markers.length >= limit ? `At the limit of ${limit} markers` : undefined
  return (
    <Page width="narrow">
      <PageHeader title="Markers" back={{ to: '/', label: 'Back to drafts' }} />
      <Stack gap={8}>
        <Section title={form.id ? 'Change marker' : 'Your markers'} description="Mark kinds of your own, next to the five colours of mark mode.">
          <Stack gap={4}>
            {error && (
              <Banner tone="danger" role="alert">
                {error}
              </Banner>
            )}
            <MarkerForm form={form} setForm={setForm} busy={busy} reason={reason ?? full} onSubmit={save} onCancel={() => setForm(EMPTY)} />
            {loading ? (
              <Skeleton variant="row" lines={2} />
            ) : markers.length === 0 ? (
              <p>No markers yet. Add one above, or let Jev suggest some.</p>
            ) : (
              <Card padding="none">
                <List>
                  {markers.map((marker) => (
                    <ListItem
                      key={marker.id}
                      title={marker.label}
                      meta={[marker.ask, `Marks: ${targetWords(marker.targets)}`]}
                      actions={
                        <Inline gap={2}>
                          <Button size="sm" ariaLabel={`Edit ${marker.label}`} disabledReason={reason} onClick={() => setForm({ id: marker.id, label: marker.label, ask: marker.ask, targets: marker.targets })}>
                            Edit
                          </Button>
                          <DeleteButton
                            label={`Remove ${marker.label}`}
                            disabledReason={reason}
                            confirm={{ title: 'Remove this marker?', body: 'Marks that use it keep it. New marks cannot use it.', confirmLabel: 'Remove marker' }}
                            onConfirm={() => remove(marker.id)}
                          />
                        </Inline>
                      }
                    />
                  ))}
                </List>
              </Card>
            )}
          </Stack>
        </Section>
        <Section title="Suggest markers" description="Jev, an outside service, reads the notes of your past marks and suggests markers.">
          <Stack gap={4}>
            <Inline gap={2}>
              <Button icon="sync" loading={scan.busy} loadingLabel="Scanning…" disabledReason={reason} onClick={suggest}>
                Scan my marks
              </Button>
            </Inline>
            {scan.error && (
              <Banner tone="danger" role="alert">
                {scan.error}
              </Banner>
            )}
            {scan.found && <Suggestions found={scan.found} adding={scan.adding} reason={reason} onAdd={addSuggested} />}
          </Stack>
        </Section>
      </Stack>
    </Page>
  )
}
