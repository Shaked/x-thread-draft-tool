import { useState } from 'react'
import MarkerPanel, { QuickMarker } from './MarkerPanel'
import IconButton from '../ui/IconButton'
import Button from '../ui/Button'
import Inline from '../ui/Inline'
import Stack from '../ui/Stack'
import SwatchPicker from '../ui/SwatchPicker'
import { swatchOptions } from '../utils/markKinds'
import { useMarksContext } from '../utils/marksContext'
import { useKinds } from '../utils/customKinds'
import './MarkToolbar.css'

export function MarkWordsButton({ onClick, loading = false, disabled = false, conflict = false }) {
  return (
    <Button size="sm" icon="marker" loading={loading} disabled={disabled} disabledReason={conflict ? 'Resolve the conflict first' : undefined} onClick={onClick}>
      Mark words
    </Button>
  )
}

export default function MarkToolbar({ mode, slim = false }) {
  return mode.markMode ? <ActiveToolbar mode={mode} slim={slim} /> : null
}

function ActiveToolbar({ mode, slim }) {
  const { kindOf, kindsFor } = useKinds()
  const { placing } = useMarksContext()
  const [adding, setAdding] = useState(false)
  if (mode.catalog?.loading || mode.catalog?.failed) {
    return (
      <Inline gap={2} align="between">
        {mode.catalog.loading ? <span role="status">Loading markers…</span> : <Button size="sm" onClick={mode.catalog.retry}>Retry loading markers</Button>}
        <Button size="sm" onClick={mode.leave}>{slim ? 'Edit' : 'Done'}</Button>
      </Inline>
    )
  }
  const text = kindsFor('text')
  const choose = marker => {
    mode.setKind(marker.kind ?? marker.id, marker)
    setAdding(false)
  }
  return (
    <Stack gap={2}>
      <Inline gap={2} align="between" wrap={false}>
        <SwatchPicker legend="Mark colour" value={mode.kind} options={swatchOptions(text)} onChange={mode.setKind} />
        {mode.catalog?.ready && <IconButton label="New marker" icon="plus" onClick={() => setAdding(true)} />}
        <Button size="sm" onClick={mode.leave}>
          {slim ? 'Edit' : 'Done'}
        </Button>
      </Inline>
      <p className="mark-toolbar__hint">
        {placing ? `Tap new words: ${placing.label}` : `${mode.brush ? 'Swipe or tap words' : 'Tap words'}: ${kindOf(mode.kind)?.label}`}
      </p>
      {mode.catalog?.ready && !text.some(kind => kind.id === 'note') && <Button size="sm" onClick={() => mode.setKind('note')}>Free note</Button>}
      {mode.catalog?.ready && adding && (
        <MarkerPanel ariaLabel="New marker" onClose={() => setAdding(false)}>
          <QuickMarker onApply={choose} onCancel={() => setAdding(false)} />
        </MarkerPanel>
      )}
    </Stack>
  )
}
