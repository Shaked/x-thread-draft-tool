import { useEffect, useState } from 'react'
import { useMarksContext } from '../utils/marksContext'
import { useKinds } from '../utils/customKinds'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import IconButton from '../ui/IconButton'
import Inline from '../ui/Inline'
import Stack from '../ui/Stack'
import MarkerPanel from './MarkerPanel'
import { MarkRow } from './PostMarks'
import { RequestRow } from './MediaReview'
import MarkHistory from './MarkHistory'
import SegmentedControl from '../ui/SegmentedControl'
import './MarkActions.css'

const VIEWS = [{ value: 'open', label: 'Open' }, { value: 'history', label: 'History' }]

const onWords = mark => (mark.target ?? 'text') === 'text'

function Review({ close, history }) {
  const [view, setView] = useState('open')
  return (
    <MarkerPanel title="Review marks" onClose={close}>
      <Button size="sm" onClick={close}>Back to thread</Button>
      {history && <SegmentedControl legend="Show" value={view} options={VIEWS} onChange={setView} />}
      {history && view === 'history' ? <MarkHistory close={close} /> : <OpenMarks close={close} />}
    </MarkerPanel>
  )
}

function OpenMarks({ close }) {
  const { marks, openMark, go } = useMarksContext()
  const { kindOf } = useKinds()
  const groups = new Map()
  for (const mark of marks) {
    const number = mark.post_index
    if (!groups.has(number)) groups.set(number, [])
    groups.get(number).push(mark)
  }
  const inspect = id => {
    close()
    openMark(id)
  }
  const selecting = go?.enabled
  const include = mark => selecting && (
    <Checkbox checked={go.checked(mark.id)} disabled={go.busy || mark.clearing}
      ariaLabel={`Send ${kindOf(mark.kind, mark.marker)?.label ?? mark.kind} on ${mark.post_index ? `post ${mark.post_index}` : 'a removed post'}${mark.quote || mark.note ? `, ${(mark.target ?? 'text') === 'text' ? mark.quote.slice(0, 80) : mark.note.slice(0, 80)}` : ''}`}
      onChange={checked => go.toggle(mark.id, checked)}>Send</Checkbox>
  )
  return (
    <>
      {selecting && go.subset && <Button size="sm" disabled={go.busy} onClick={go.useAll}>Use all marks</Button>}
      {selecting && <p aria-live="polite">{go.count} selected</p>}
      {selecting && go.saveError && (
        <Stack gap={2}>
          <p role="alert">Some marks did not save. Review what remains before sending.</p>
          <Button size="sm" onClick={go.reviewSaveError}>Use saved marks</Button>
        </Stack>
      )}
      {!marks.length && <p>No open marks</p>}
      {[...groups].map(([number, entries]) => {
        const words = entries.filter(onWords)
        const media = entries.filter(mark => !onWords(mark))
        return (
          <section key={number ?? 'removed'} className="mark-review">
            <h3>{number ? 'Post ' + number : 'Removed posts'}</h3>
            {words.map(mark => (
              <div key={mark.id} className="mark-review__word">
                {include(mark)}
                <p dir="auto">{kindOf(mark.kind, mark.marker)?.en}</p>
                <ul className="post-marks"><MarkRow mark={mark} onOpen={inspect} /></ul>
              </div>
            ))}
            {media.length > 0 && <ul className="post-marks">
              {media.map((mark, index) => <RequestRow key={mark.id} mark={mark} number={index + 1} selection={include(mark)} />)}
            </ul>}
          </section>
        )
      })}
    </>
  )
}

function Placing({ cancel }) {
  useEffect(() => {
    const escape = (event) => { if (event.key === 'Escape') cancel() }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  })
  return (
    <div className="mark-actions mark-actions--placing">
      <span role="status">Tap new words</span>
      <Button size="sm" onClick={cancel}>Cancel</Button>
    </div>
  )
}

export default function MarkActions({ active, children }) {
  const { marks, canUndo, undoing, undo, panel, setPanel, go, markerMode, placing, setPlacing } = useMarksContext()
  if (!active) return children
  const count = marks.length
  const label = count === 1 ? '1 mark' : count + ' marks'
  const close = () => setPanel(null)
  const history = Boolean(markerMode?.catalog?.ready)
  if (placing) return <Placing cancel={() => setPlacing(null)} />
  return (
    <>
      <div className="mark-actions">
        <Button icon="undo" size="sm" onClick={undo} disabled={!canUndo || undoing || go?.preparing} ariaLabel="Undo last mark">Undo</Button>
        <Button icon="rules" size="sm" onClick={() => setPanel('review')} disabled={!count && !history} expanded={panel === 'review'} ariaLabel={'Review ' + label}>
          <span aria-live="polite">{label}</span>
        </Button>
        <IconButton icon="more" label="Draft actions" expanded={panel === 'actions'} onClick={() => setPanel('actions')} />
      </div>
      {panel === 'review' && <Review close={close} history={history} />}
      {panel === 'actions' && (
        <MarkerPanel title="Draft actions" onClose={close}>
          <Stack gap={3}>
            <Inline gap={2}>{children}</Inline>
            <Button size="sm" onClick={close}>Back to thread</Button>
          </Stack>
        </MarkerPanel>
      )}
    </>
  )
}
