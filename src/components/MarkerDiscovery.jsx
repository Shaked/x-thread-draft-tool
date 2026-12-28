import { useState } from 'react'
import { nextColor } from '../utils/markerColors'
import { MARKER_SEEDS, markKindOf } from '../utils/markKinds'
import { useMarkerScan } from '../utils/useMarkerScan'
import Banner from '../ui/Banner'
import Badge from '../ui/Badge'
import Button from '../ui/Button'
import Card from '../ui/Card'
import Inline from '../ui/Inline'
import { MarkerSample } from '../ui/MarkerColor'
import Section from '../ui/Section'
import Stack from '../ui/Stack'
import MarkerEditor, { saveMarker, targetWords } from './MarkerEditor'
import './MarkerDiscovery.css'

function Frequency({ value, total, noun, label }) {
  const amount = value === 1 ? '1 ' + noun : value + ' ' + noun + 's'
  return (
    <div className="marker-count">
      <meter value={value} min={0} max={Math.max(1, total)} aria-label={label} aria-valuetext={amount} />
      <span dir="auto">{amount}</span>
    </div>
  )
}

export function MarkerUsage({ usage = [], markers }) {
  return (
    <Section title="Marker usage" description="Every saved mark counts once, with or without a note.">
      {usage.length ? (
        <Card>
          <Stack as="ol" gap={4}>
            {usage.map(one => {
              const base = markKindOf(one.slot ?? one.kind)
              const earlier = one.marker_id && !markers.some(marker => (marker.kind ?? marker.id) === one.kind)
              return (
                <li className="marker-usage" key={one.kind}>
                  <Inline gap={2}>
                    <MarkerSample color={one.color ?? MARKER_SEEDS[one.kind] ?? MARKER_SEEDS.custom} underline={base?.underline}>{one.label}</MarkerSample>
                    <Badge>{one.source === 'override' ? 'Override' : one.source === 'custom' ? 'Custom' : 'Default'}</Badge>
                    {earlier && <Badge>Earlier version</Badge>}
                  </Inline>
                  <Frequency value={one.count} total={usage[0].count} noun="mark" label={one.label} />
                </li>
              )
            })}
          </Stack>
        </Card>
      ) : <p>Apply a marker to see how often you use it.</p>}
    </Section>
  )
}

function Suggestion({ suggestion, catalog, maximum, onAdded, disabled }) {
  const { markers, reason, full } = catalog
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [request] = useState(() => crypto.randomUUID())
  const [retry, setRetry] = useState(null)
  const { label, ask, targets, matches, examples } = suggestion
  const save = marker => {
    catalog.onSave(marker)
    onAdded(suggestion)
  }
  const add = async () => {
    setBusy(true)
    setError(null)
    const form = retry ?? { ...suggestion, color: nextColor(markers) }
    try {
      save(await saveMarker(form, suggestion, request))
    } catch (err) {
      setError(err.message)
      if (!err.status || err.status >= 500) setRetry(form)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card>
      <Stack gap={2}>
        <h3 className="marker-suggestion__label" dir="auto">{label}</h3>
        <Frequency value={matches} total={maximum} noun="note" label={label} />
        <p dir="auto">{ask}</p>
        <p className="marker-editor__meta">{targetWords(targets)}</p>
        <details className="marker-suggestion__examples">
          <summary>Original notes</summary>
          <Stack gap={2}>
            {examples.map((note, index) => <q dir="auto" key={index}>{note}</q>)}
          </Stack>
        </details>
        {error && <Banner tone="danger" role="alert">{error}</Banner>}
        {editing ? (
          <MarkerEditor initial={suggestion} markers={markers} reason={reason ?? full} onSaved={save} onCancel={() => setEditing(false)} />
        ) : (
          <Inline gap={2}>
            <Button variant="primary" icon="plus" ariaLabel={`Add ${label}`} loading={busy} disabled={disabled} disabledReason={reason ?? full} onClick={add}>Add</Button>
            <Button ariaLabel={`Edit suggestion ${label}`} disabled={disabled || busy} disabledReason={reason} onClick={() => setEditing(true)}>Edit</Button>
          </Inline>
        )}
      </Stack>
    </Card>
  )
}

function Results({ state, catalog }) {
  const { found, added, busy } = state
  if (!found) return null
  const { marks, total, scanned, suggestions, partial } = found
  if (!total) return <p role="status">No notes yet. Write a note on any mark to give Jev something to compare.</p>
  return (
    <Stack gap={3}>
      <p role="status" dir="auto">{partial ? `Partial results · ${scanned} of ${total} notes checked` : `Read ${scanned} ${scanned === 1 ? 'note' : 'notes'} of ${marks} ${marks === 1 ? 'mark' : 'marks'}.`}</p>
      {!partial && !suggestions.length && <p>{found.saved ? 'All suggestions added.' : 'No new patterns. A suggestion needs at least two notes that ask for the same thing.'}</p>}
      {suggestions.map(one => <Suggestion key={one.key} suggestion={one} catalog={catalog} maximum={suggestions[0].matches} onAdded={added} disabled={busy || partial} />)}
    </Stack>
  )
}

export default function MarkerDiscovery({ userId, catalog }) {
  const state = useMarkerScan(userId)
  const { busy, cursor, paused, scan, stop, error } = state
  return (
    <div id="jev" className="marker-suggestion">
      <Section title="New markers" description="Find requests you repeat that your markers don’t cover.">
        <Stack gap={3}>
          <p dir="auto" className="marker-editor__meta">When you scan, Jev, an outside service, checks your written notes on open and cleared marks against your markers and their use. Locked drafts are excluded. Scans count towards your daily Jev limit.</p>
          <Inline gap={2}>
            <Button icon="sync" loading={busy} loadingLabel="Scanning…" disabledReason={catalog.reason} onClick={scan}>{cursor ? 'Resume scan' : 'Scan my marks'}</Button>
            {busy && <Button onClick={stop} disabled={paused}>{paused ? 'Pausing…' : 'Pause'}</Button>}
          </Inline>
          {error && <Banner tone="danger" role="alert">{error}</Banner>}
          {cursor && !busy && <p>Scan paused. Resume from the last completed batch.</p>}
          <Results state={state} catalog={catalog} />
        </Stack>
      </Section>
    </div>
  )
}
