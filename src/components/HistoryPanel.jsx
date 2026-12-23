import { useCallback, useEffect, useRef, useState } from 'react'
import { draftsApi } from '../utils/api'
import { diffDrafts } from '../utils/revisionDiff'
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

// The post with this id and occurrence number in a list of posts (a draft may hold two posts with one id).
function findPost(posts, id, n) {
  let seen = 0
  for (const post of posts ?? []) {
    if ((post?.id ?? null) !== (id ?? null)) continue
    if (seen === n) return post
    seen += 1
  }
  return undefined
}

// The two sides of a compare. In "Compare with current" the diff starts from the draft now, so its "before" is Now.
const NAMES = {
  current: (seq) => ({ first: 'Now', second: `In revision ${seq}`, legend: `Struck through: in the draft now. Underlined: in revision ${seq}.` }),
  previous: () => ({ first: 'Before', second: 'After', legend: 'Struck through: in the revision before. Underlined: in this revision.' })
}

// The changed posts of a diff, in the order of their place, as { key, index, number, ... } rows.
export function changeRows(diff, state, from = { posts: [] }, names = NAMES.previous()) {
  const movedFrom = new Map(diff.moved.map((m) => [`${m.id}:${m.n}`, m.from + 1]))
  const badge = (id, n) => movedFrom.get(`${id}:${n}`)
  const rows = []
  if (diff.title) rows.push({ key: 'title', index: -1, kind: 'title', title: diff.title })
  for (const e of diff.edited) rows.push({ key: `e${e.id}:${e.n}`, index: e.index, kind: 'edited', e, moved: badge(e.id, e.n) })
  const editedKeys = new Set(diff.edited.map((e) => `${e.id}:${e.n}`))
  for (const m of diff.moved) {
    if (!editedKeys.has(`${m.id}:${m.n}`)) rows.push({ key: `m${m.id}:${m.n}`, index: m.to, kind: 'moved', text: state.posts[m.to]?.text ?? '', moved: m.from + 1 })
  }
  for (const r of diff.rewritten) rows.push({ key: `w${r.index}`, index: r.index, kind: 'rewritten', r, before: findPost(from.posts, r.fromId, r.fromN)?.text })
  for (const a of diff.added) rows.push({ key: `a${a.index}`, index: a.index, kind: 'added', a })
  for (const r of diff.removed) rows.push({ key: `r${r.index}`, index: r.index, kind: 'removed', r, text: from.posts?.[r.index]?.text ?? '' })
  return rows.sort((p, q) => p.index - q.index).map((row) => ({ ...row, names }))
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

// A post text under a label.
const Labelled = ({ label, text }) => (
  <>
    <p className="history-post__label">{label}</p>
    <PostText text={text} />
  </>
)

// A rewritten post shows both texts: the start state's post (a total rewrite has no word diff) and the new one.
function Rewritten({ row }) {
  const { r, names } = row
  const before = row.before ?? (r.words ? textOf(r.words, ['same', 'del']) : null)
  return (
    <>
      {before !== null && <Labelled label={names.first} text={before} />}
      <Labelled label={names.second} text={r.post?.text ?? ''} />
    </>
  )
}

function ChangeBody({ row }) {
  if (row.kind === 'title') return <Words parts={[{ op: 'del', text: row.title.before ?? '' }, { op: 'ins', text: row.title.after ?? '' }]} />
  if (row.kind === 'edited') return row.e.words ? <Words parts={row.e.words} /> : <PostText text={row.e.post?.text ?? ''} />
  if (row.kind === 'moved') return <PostText text={row.text} />
  if (row.kind === 'added') return <Labelled label={row.names.second} text={row.a.post?.text ?? ''} />
  if (row.kind === 'rewritten') return <Rewritten row={row} />
  if (row.kind === 'removed') return <Labelled label={row.names.first} text={row.text} />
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

// A locked draft (#398): the server sends sealed states and no diff (`diff: null`). Both sides are opened in this browser
// with `openState` and diffed here. A normal draft's answer has its diff and is used as it is.
async function openedAnswer(answer, from, openState) {
  if (answer.diff !== null || !openState) return { ...answer, from }
  const [state, before] = await Promise.all([openState(answer.state), openState(from)])
  return { ...answer, state, from: before, diff: diffDrafts(before, state) }
}

function RevisionView({ draftId, seq, row, locked, readOnly, onBack, onRestore, openState }) {
  const ask = useConfirm()
  const [view, setView] = useState('current')
  const [data, setData] = useState(null)
  // The error and what "Try again" does: reload the compare, or send the restore again.
  const [failure, setFailure] = useState(null)
  const [busy, setBusy] = useState(false)
  // Only the newest request may set the data: a slower, older one (another view) is ignored.
  const latest = useRef(0)
  const load = useCallback(() => {
    const run = ++latest.current
    setData(null)
    setFailure(null)
    const read = async () => {
      if (view === 'current') {
        // The diff starts from the draft now, and the route answers without its version: read the draft before and after, and
        // read again when another app saved in between (the same bracket as get_revision), so both come from one state.
        for (let attempt = 0; attempt < 3; attempt++) {
          const first = await draftsApi.get(draftId)
          const answer = await draftsApi.revision(draftId, seq, 'current')
          const second = await draftsApi.get(draftId)
          if (second.version === first.version) return openedAnswer(answer, second, openState)
        }
        throw new Error('The draft keeps changing. Try again.')
      }
      const answer = await draftsApi.revision(draftId, seq)
      // The revision before: its text is shown for rewritten and removed posts.
      let from = { title: '', posts: [] }
      if (view === 'previous' && typeof answer.against === 'number') from = (await draftsApi.revision(draftId, answer.against)).state
      return openedAnswer(answer, from, openState)
    }
    read().then(
      (answer) => run === latest.current && setData(answer),
      (err) => run === latest.current && setFailure({ message: err.message, retry: 'load' })
    )
  }, [draftId, seq, view, openState])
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
    if (ok) await sendRestore()
  }
  const sendRestore = async () => {
    setBusy(true)
    setFailure(null)
    try {
      await onRestore(seq)
    } catch (err) {
      setFailure({ message: err.message, retry: 'restore' })
      setBusy(false)
    }
  }

  const names = (view === 'current' ? NAMES.current : NAMES.previous)(seq)
  const rows = data && view !== 'preview' ? changeRows(data.diff, data.state, data.from, names) : []
  return (
    <Stack gap={3}>
      <div>
        <Button variant="ghost" icon="back" mirror onClick={onBack} disabled={locked}>All revisions</Button>
      </div>
      <p className="history-revision" dir="auto">{rowTitle(row)}</p>
      <SegmentedControl legend="Show" value={view} options={VIEWS} onChange={setView} orientation="column" />
      {failure && (
        <Banner tone="danger" role="alert" actions={<Button variant="secondary" icon="sync" onClick={failure.retry === 'restore' ? sendRestore : load}>Try again</Button>}>
          <span dir="auto">{failure.message}</span>
        </Banner>
      )}
      {!data && !failure && <Skeleton lines={3} />}
      {data && view === 'preview' && <Preview state={data.state} />}
      {data && view !== 'preview' && rows.length > 0 && <p className="history-legend">{names.legend}</p>}
      {data && view !== 'preview' && (rows.length === 0 ? <p>No changes</p> : <ul className="history-posts">{rows.map((r) => <ChangeRow key={r.key} row={r} />)}</ul>)}
      <Button variant="primary" onClick={restore} loading={busy} disabled={readOnly}>Restore this version</Button>
    </Stack>
  )
}

// `onRestore(seq)` restores and resolves ('restored' or 'conflict') when the editor shows the answer; it throws the API error otherwise.
// `openState(sealed)` opens a sealed state of a locked draft (#398); used only for an answer with no diff.
export default function HistoryPanel({ open, onClose, draftId, onRestore, readOnly = false, openState = null }) {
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
      <HistoryBody draftId={draftId} onRestore={onRestore} readOnly={readOnly} restoring={restoring} onRestoring={setRestoring} openState={openState} />
    </Dialog>
  )
}

// Mounted while the panel is open, so every opening starts at the list.
function HistoryBody({ draftId, onRestore, readOnly, restoring, onRestoring, openState }) {
  const [rows, setRows] = useState(null)
  const [next, setNext] = useState(null)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(null)
  const [loadingMore, setLoadingMore] = useState(false)

  // Only the newest list request may write: a restore reloads the list while an older "Load more" can still be waiting.
  const listRun = useRef(0)
  const loadFirst = useCallback(() => {
    listRun.current++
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
    const run = listRun.current
    setLoadingMore(true)
    try {
      const data = await draftsApi.revisions(draftId, { before: next })
      if (run !== listRun.current) return
      setRows((current) => (current ? [...current, ...data.revisions] : current))
      setNext(data.next_before)
    } catch (err) {
      if (run === listRun.current) setError(err.message)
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
        <RevisionView key={row.seq} draftId={draftId} seq={row.seq} row={row} locked={restoring} readOnly={readOnly} onBack={() => setSelected(null)} onRestore={restore} openState={openState} />
      ) : (
        <Stack gap={3}>
          {error && (
            <Banner tone="danger" role="alert" actions={<Button variant="secondary" icon="sync" onClick={loadFirst}>Try again</Button>}>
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
