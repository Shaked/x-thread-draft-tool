import { useMemo, useState } from 'react'
import Button from '../ui/Button'
import Count from '../ui/Count'
import Inline from '../ui/Inline'
import Input from '../ui/Input'
import Stack from '../ui/Stack'
import { useMarksContext } from '../utils/marksContext'
import { MAX_CHARS } from '../utils/postLimit'
import { xLength } from '../utils/xLength'
import MarkerPanel from './MarkerPanel'

const fit = `Fit in ${MAX_CHARS} characters.`
const expand = `Go over ${MAX_CHARS} for “Show more”.`

function LengthRequest({ postId, number, count, mark, close }) {
  const { media } = useMarksContext()
  const [note, setNote] = useState(mark ? mark.note || fit : '')
  const left = MAX_CHARS - count
  function save(event) {
    event.preventDefault()
    if (!note.trim()) return
    if (mark) media.change(mark, { note: note.trim() })
    else media.add({ post_id: postId, target: 'post', quote: '' }, 'post_length', note.trim())
    close()
  }
  return (
    <MarkerPanel title={`Post ${number} · ${left < 0 ? -left + ' over' : left + ' left'}`} onClose={close}>
      <form onSubmit={save}>
        <Stack gap={3}>
          <Inline>
            <Button size="sm" onClick={() => setNote(fit)}>Fit in {MAX_CHARS}</Button>
            <Button size="sm" onClick={() => setNote(expand)}>Use Show more</Button>
          </Inline>
          <Input ariaLabel="Length request" value={note} onChange={setNote} placeholder="Add five characters…" maxLength={1000} />
          <Inline>
            <Button type="submit" variant="primary" disabled={!note.trim()}>{mark ? 'Save' : 'Mark length'}</Button>
            <Button variant="ghost" onClick={close}>Cancel</Button>
            {mark && <Button variant="ghost" onClick={() => { media.clear(mark); close() }}>Clear</Button>}
          </Inline>
        </Stack>
      </form>
    </MarkerPanel>
  )
}

export default function PostLength({ postId, number, text }) {
  const { marks, enabled, loaded, panel, setPanel, undoPending } = useMarksContext()
  const count = useMemo(() => xLength(text ?? ''), [text])
  const value = <bdi dir="ltr"><Count value={count} /><span>/{MAX_CHARS}</span></bdi>
  if (!enabled) return value
  const mark = marks.find(item => item.post_id === postId && item.kind === 'post_length' && item.status === 'ok')
  const key = 'length:' + postId
  const open = panel === key
  const close = () => setPanel(null)
  const label = `${mark ? 'Edit' : 'Mark'} length of post ${number}, ${count}/${MAX_CHARS}`
  return (
    <div className="mark-length" data-over={count > MAX_CHARS} data-marked={!!mark}>
      <Button
        size="sm"
        variant="ghost"
        icon={mark ? 'check' : 'compose'}
        ariaLabel={label}
        title={mark?.note || label}
        disabled={!loaded || undoPending?.(postId) || (mark?.clearing && !mark.saving)}
        loading={mark?.clearing && mark.saving}
        expanded={open}
        onClick={() => setPanel(open ? null : key)}
      >
        {value}
      </Button>
      {open && <LengthRequest postId={postId} number={number} count={count} mark={mark} close={close} />}
    </div>
  )
}
