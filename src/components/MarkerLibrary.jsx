import { useState } from 'react'
import { MARKER_SEEDS, TEXT_KIND_IDS, markKindOf } from '../utils/markKinds'
import Badge from '../ui/Badge'
import Button from '../ui/Button'
import Card from '../ui/Card'
import DeleteButton from '../ui/DeleteButton'
import Inline from '../ui/Inline'
import { MarkerSample } from '../ui/MarkerColor'
import Section from '../ui/Section'
import Stack from '../ui/Stack'
import MarkerEditor, { targetWords } from './MarkerEditor'
import './MarkerLibrary.css'

function defaults(markers) {
  return TEXT_KIND_IDS.map(slot => {
    const saved = markers.find(one => one.slot === slot)
    const kind = markKindOf(slot)
    return saved ?? { slot, label: kind.label, ask: kind.en, color: MARKER_SEEDS[slot], targets: ['text'] }
  })
}

function MarkerRow({ marker, catalog, onEdit, editing, onCancel }) {
  const { markers, reason, onRemove, onSave } = catalog
  const { id, label, ask, color, targets, slot } = marker
  const original = markKindOf(slot)
  return (
    <li className="marker-library__row">
      <div className="marker-library__name">
        <MarkerSample color={color ?? MARKER_SEEDS.custom} underline={original?.underline}>{label}</MarkerSample>
        {slot && id && <Badge>Override</Badge>}
      </div>
      {!editing && (
        <Button ariaLabel={`Edit ${label}`} disabled={catalog.formOpen} disabledReason={reason} onClick={onEdit}>Edit</Button>
      )}
      {editing ? (
        <div className="marker-library__details">
          <MarkerEditor markers={markers} initial={marker} reason={reason} onSaved={onSave} onCancel={onCancel} />
        </div>
      ) : (
        <div className="marker-library__details">
          <p dir="auto">{ask}</p>
          {id && <Inline gap={2} align="between">
            <span className="marker-editor__meta">{slot ? `Replaces ${original.label}` : targetWords(targets)}</span>
            {slot ? (
              <Button ariaLabel={`Restore default · ${original.label}`} disabledReason={reason} onClick={() => onRemove(marker)}>Restore default</Button>
            ) : (
              <DeleteButton
                label={`Remove ${label}`}
                disabledReason={reason}
                confirm={{ title: 'Remove this marker?', body: 'Marks that use it keep it. New marks cannot use it.', confirmLabel: 'Remove marker' }}
                onConfirm={() => onRemove(marker)}
              />
            )}
          </Inline>}
        </div>
      )}
    </li>
  )
}

export default function MarkerLibrary({ catalog }) {
  const { markers, limit, reason, full } = catalog
  const [editing, setEditing] = useState(null)
  const cancel = () => setEditing(null)
  const formOpen = editing !== null
  const custom = markers.filter(one => !one.slot)
  const save = marker => {
    catalog.onSave(marker)
    cancel()
  }
  const list = items => (
    <Card padding="none">
      <ul className="marker-library">
        {items.map(marker => {
          const key = marker.slot ?? marker.id
          return <MarkerRow key={key} marker={marker} catalog={{ ...catalog, formOpen, onSave: save }} editing={editing === key} onEdit={() => setEditing(key)} onCancel={cancel} />
        })}
      </ul>
    </Card>
  )
  return (
    <Stack gap={6}>
      <Inline gap={2}>
        <Button icon="plus" variant="primary" disabled={formOpen} disabledReason={reason} onClick={() => setEditing('new')}>New marker</Button>
        <Button href="#jev">Jev suggestions</Button>
      </Inline>
      {editing === 'new' && (
        <Card>
          <MarkerEditor markers={markers} reason={reason ?? full} onSaved={save} onCancel={cancel} />
        </Card>
      )}
      <Section title="Five defaults" description="Change what each colour asks for. Earlier marks keep their original instructions.">
        {list(defaults(markers))}
      </Section>
      <Section title="Your markers" description={`${custom.length} of ${limit} custom markers`}>
        {custom.length ? list(custom) : <p>Save a note as a marker while you work, or add one here.</p>}
      </Section>
    </Stack>
  )
}
