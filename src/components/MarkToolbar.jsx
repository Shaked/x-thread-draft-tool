import Button from '../ui/Button'
import Inline from '../ui/Inline'
import Stack from '../ui/Stack'
import SwatchPicker from '../ui/SwatchPicker'
import { swatchOptions } from '../utils/markKinds'
import { useKinds } from '../utils/customKinds'
import './MarkToolbar.css'

/** The button that enters mark mode (docs/plans/draft-marks.md 3.1), beside the Lock button. `loading` while the pending save runs. */
export function MarkWordsButton({ onClick, loading = false, disabled = false, conflict = false }) {
  return (
    <Button size="sm" icon="marker" loading={loading} disabled={disabled} disabledReason={conflict ? 'Resolve the conflict first' : undefined} onClick={onClick}>
      Mark words
    </Button>
  )
}

/**
 * The mark mode toolbar, passed to PageHeader as `below` so it sticks with the header (3.2). `mode` is what `useMarkMode` answers; nothing is
 * drawn outside mark mode. Line 1: the five colours and, at the inline end, the button back to edit mode: "Edit" with `slim` (the flag `slim_header`), else "Done". Line 2: what a tap does with the chosen colour, and with the finger brush
 * (`mode.brush`, brush plan 3.8) a swipe too.
 */
export default function MarkToolbar({ mode, slim = false }) {
  const { kindOf, kindsFor } = useKinds()
  if (!mode.markMode) return null
  return (
    <Stack gap={2}>
      <Inline gap={2} align="between" wrap={false}>
        <SwatchPicker legend="Mark colour" value={mode.kind} options={swatchOptions(kindsFor('text'))} onChange={mode.setKind} />
        <Button size="sm" onClick={mode.leave}>
          {slim ? 'Edit' : 'Done'}
        </Button>
      </Inline>
      <p className="mark-toolbar__hint">
        {mode.brush ? 'Swipe or tap words' : 'Tap words'}: {kindOf(mode.kind)?.label}
      </p>
    </Stack>
  )
}
