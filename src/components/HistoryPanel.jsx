import { useCallback, useEffect, useRef, useState } from 'react'
import { draftsApi } from '../utils/api'
import Dialog, { useConfirm } from '../ui/Dialog'
import Banner from '../ui/Banner'
import Badge from '../ui/Badge'
import Button from '../ui/Button'
import EmptyState from '../ui/EmptyState'
import SegmentedControl from '../ui/SegmentedControl'
import Skeleton from '../ui/Skeleton'
import Stack from '../ui/Stack'
import { List, ListItem } from '../ui/List'
import './HistoryPanel.css'

// The History panel (E273 task H9): the revisions of a draft, one read-only, a compare, and a restore. English only,
// like the rest of the app (it has no translation files); post text is user text and always has dir="auto".

const VIEWS = [
  { value: 'current', label: 'Compare with current' },
  { value: 'previous', label: 'Compare with the revision before' },
  { value: 'preview', label: 'Preview' }
]

/** "just now", "3 min ago", "2 h ago", "4 d ago". */
export function agoText(iso, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000))
  if (!Number.isFinite(seconds) || seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`
  return `${Math.floor(seconds / 86400)} d ago`
}

const rowTitle = (r) => [r.actor_name || r.actor_kind, agoText(r.created_at), r.label || r.summary].filter(Boolean).join(' · ')

// A post's text in a box that reads in its own direction.
const PostText = ({ text }) => (
  <p className="history-post__text" dir="auto">
    {text}
  </p>
)

// Word parts of a diff: removed words struck through, added words underlined (never colour alone).
function Words({ parts }) {
  return (
    <p className="history-post__text" dir="auto">
      {parts.map((part, i) =>
        part.op === 'del' ? <del key={i}>{part.text}</del> : part.op === 'ins' ? <ins key={i}>{part.text}</ins> : <span key={i}>{part.text}</span>
      )}
    </p>
  )
}

const textOf = (parts, ops) => parts.filter((p) => ops.includes(p.op)).map((p) => p.text).join('')

// The changed posts of a diff, in the order of their place, as { key, index, number, ... } rows.
export function changeRows(diff, state) {
  const movedFrom = new Map(diff.moved.map((m) => [`${m.id}:${m.n}`, m.from + 1]))
  const badge = (id, n) => movedFrom.get(`${id}:${n}`)
  const rows = []
  if (diff.title) rows.push({ key: 'title', index: -1, kind: 'title', title: diff.title })
  for (const e of diff.edited) rows.push({ key: `e${e.id}:${e.n}`, index: e.index, kind: 'edited', e, moved: badge(e.id, e.n) })
  const editedKeys = new Set(diff.edited.map((e) => `${e.id}:${e.n}`))
  for (const m of diff.moved) {
    if (!editedKeys.has(`${m.id}:${m.n}`)) rows.push({ key: `m${m.id}:${m.n}`, index: m.to, kind: 'moved', text: state.posts[m.to]?.text ?? '', moved: m.from + 1 })
  }
  for (const r of diff.rewritten) rows.push({ key: `w${r.index}`, index: r.index, kind: 'rewritten', r })
  for (const a of diff.added) rows.push({ key: `a${a.index}`, index: a.index, kind: 'added', a })
  for (const r of diff.removed) rows.push({ key: `r${r.index}`, index: r.index, kind: 'removed', r })
  return rows.sort((p, q) => p.index - q.index)
}

const headingOf = (row) =>
  ({
    title: 'Title',
    edited: `Post ${row.index + 1} changed`,
    moved: `Post ${row.index + 1} moved`,
    rewritten: `Post ${row.index + 1} rewritten`,
    added: `Post ${row.index + 1} added`,
    removed: `Post ${row.index + 1} removed`
  })[row.kind]

// A rewritten post shows before and after; the before text comes from the word diff, which is null for a total rewrite.
function Rewritten({ r }) {
  return (
    <>
      {r.words && (
        <>
          <p className="history-post__label">Before</p>
          <PostText text={textOf(r.words, ['same', 'del'])} />
        </>
      )}
      <p className="history-post__label">After</p>
      <PostText text={r.post?.text ?? ''} />
    </>
  )
}

function ChangeBody({ row }) {
  if (row.kind === 'title') return <Words parts={[{ op: 'del', text: row.title.before ?? '' }, { op: 'ins', text: row.title.after ?? '' }]} />
  if (row.kind === 'edited') return row.e.words ? <Words parts={row.e.words} /> : <PostText text={row.e.post?.text ?? ''} />
  if (row.kind === 'moved') return <PostText text={row.text} />
  if (row.kind === 'added') return <PostText text={row.a.post?.text ?? ''} />
  if (row.kind === 'rewritten') return <Rewritten r={row.r} />
  return null
}

function ChangeRow({ row }) {
  const images = row.e?.images
  return (
    <li className="history-post">
      <div className="history-post__head">
        <h4>{headingOf(row)}</h4>
        {row.moved && <Badge>{`moved from ${row.moved}`}</Badge>}
        {images && <Badge>{`images: +${images.added} −${images.removed}`}</Badge>}
      </div>
      <ChangeBody row={row} />
    </li>
  )
}

function Preview({ state }) {
  return (
    <ol className="history-posts">
      {state.posts.map((post, i) => (
        <li key={i} className="history-post">
          <h4>{`Post ${i + 1}`}</h4>
          <PostText text={post?.text ?? ''} />
        </li>
      ))}
    </ol>
  )
}

function RevisionView({ draftId, seq, row, locked, onBack, onRestore }) {
  const ask = useConfirm()
  const [view, setView] = useState('current')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  // Only the newest request may set the data: a slower, older one (another view) is ignored.
  const latest = useRef(0)
  const load = useCallback(() => {
    const run = ++latest.current
    setData(null)
    setError(null)
    draftsApi.revision(draftId, seq, view === 'current' ? 'current' : undefined).then(
      (answer) => run === latest.current && setData(answer),
      (err) => run === latest.current && setError(err.message)
    )
  }, [draftId, seq, view])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the revision is fetched again when the view changes
    load()
  }, [load])

  const restore = async () => {
    const ok = await ask({
      title: 'Restore this version',
      body: 'Your current text stays in History. You can undo this.',
      confirmLabel: 'Restore this version'
    })
    if (!ok) return
    setBusy(true)
    try {
      await onRestore(seq)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const rows = data && view !== 'preview' ? changeRows(data.diff, data.state) : []
  return (
    <Stack gap={3}>
      <div>
        <Button variant="ghost" onClick={onBack} disabled={locked}>← All revisions</Button>
      </div>
      <p className="history-revision" dir="auto">{rowTitle(row)}</p>
      <SegmentedControl legend="Show" value={view} options={VIEWS} onChange={setView} orientation="column" />
      {error && (
        <Banner tone="danger" role="alert" actions={<Button variant="secondary" onClick={load}>Try again</Button>}>
          {error}
        </Banner>
      )}
      {!data && !error && <Skeleton lines={3} />}
      {data && view === 'preview' && <Preview state={data.state} />}
      {data && view !== 'preview' && (rows.length === 0 ? <p>No changes</p> : <ul className="history-posts">{rows.map((r) => <ChangeRow key={r.key} row={r} />)}</ul>)}
      <Button variant="primary" onClick={restore} loading={busy}>Restore this version</Button>
    </Stack>
  )
}

// `onRestore(seq)` restores and resolves ('restored' or 'conflict') when the editor shows the answer; it throws the API error otherwise.
export default function HistoryPanel({ open, onClose, draftId, onRestore }) {
  // While a restore runs the panel cannot be closed: the editor behind it is locked, so no text is typed before the answer lands.
  const [restoring, setRestoring] = useState(false)
  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!restoring}
      title="History"
      placement="sheet-start"
      actions={[{ label: 'Close', variant: 'secondary', onClick: onClose, disabled: restoring }]}
    >
      <HistoryBody draftId={draftId} onRestore={onRestore} restoring={restoring} onRestoring={setRestoring} />
    </Dialog>
  )
}

// Mounted while the panel is open, so every opening starts at the list.
function HistoryBody({ draftId, onRestore, restoring, onRestoring }) {
  const [rows, setRows] = useState(null)
  const [next, setNext] = useState(null)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(null)
  const [loadingMore, setLoadingMore] = useState(false)

  const loadFirst = useCallback(() => {
    setRows(null)
    setError(null)
    draftsApi.revisions(draftId).then(
      (data) => {
        setRows(data.revisions)
        setNext(data.next_before)
      },
      (err) => setError(err.message)
    )
  }, [draftId])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the list is read when the panel opens
    loadFirst()
  }, [loadFirst])

  const loadMore = async () => {
    setLoadingMore(true)
    try {
      const data = await draftsApi.revisions(draftId, { before: next })
      setRows((current) => [...current, ...data.revisions])
      setNext(data.next_before)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoadingMore(false)
    }
  }

  const restore = async (seq) => {
    if (restoring) return
    onRestoring(true)
    let result
    try {
      result = await onRestore(seq)
    } finally {
      onRestoring(false)
    }
    if (result === 'conflict') return
    setSelected(null)
    loadFirst()
  }

  // Keyboard: when the list loads or the view changes, the button that was clicked is gone, so focus goes to the first button here.
  const panel = useRef(null)
  const listReady = rows !== null
  useEffect(() => {
    panel.current?.querySelector('button')?.focus()
  }, [selected, listReady])

  const row = rows?.find((r) => r.seq === selected)
  return (
    <div className="history-panel" ref={panel}>
      {row ? (
        <RevisionView key={row.seq} draftId={draftId} seq={row.seq} row={row} locked={restoring} onBack={() => setSelected(null)} onRestore={restore} />
      ) : (
        <Stack gap={3}>
          {error && (
            <Banner tone="danger" role="alert" actions={<Button variant="secondary" onClick={loadFirst}>Try again</Button>}>
              {error}
            </Banner>
          )}
          {!rows && !error && <Skeleton lines={4} />}
          {rows && rows.length === 0 && <EmptyState title="No history yet" />}
          {rows && rows.length > 0 && (
            <List>
              {rows.map((r) => (
                <ListItem key={r.seq} title={rowTitle(r)} actions={<Button variant="secondary" size="sm" onClick={() => setSelected(r.seq)} ariaLabel={`Open revision ${r.seq}`}>Open</Button>} />
              ))}
            </List>
          )}
          {next !== null && rows && (
            <Button variant="secondary" onClick={loadMore} loading={loadingMore}>Load more</Button>
          )}
        </Stack>
      )}
    </div>
  )
}
