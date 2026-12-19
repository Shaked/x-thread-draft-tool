import { createContext, createElement, Fragment, useContext, useState } from 'react'
import { MarkDialogHost } from '../components/MarkDialog'
import { useMarks } from './useMarks'

// The marks of the open draft for the editor's two modes (docs/plans/draft-marks.md 3.5 to 3.7). `MarksProvider` sits around the main panel
// of the draft screen and also carries the editor's `flush` (it saves pending edits), which the marks written from edit mode wait for.
// It draws the one mark dialog, so a tap in mark mode and a row of a marks list in either mode open the same dialog:
// `openMark(id)` opens a mark that exists, `openNew(spec)` a note mark that Save creates (`spec`: `{ post_id, start, end, quote, kind, note }`).
// `enabled` says mark features are available here (edit mode's "Mark text" shows only then). Outside a provider the answer is empty, not
// enabled, and every write does nothing.
const NOTHING = async () => ({ ok: false })
const NONE = {
  enabled: false,
  marks: [],
  loaded: false,
  flush: async () => true,
  create: () => {},
  grow: () => {},
  merge: () => {},
  clearQuietly: async () => {},
  createNow: NOTHING,
  update: NOTHING,
  remove: NOTHING,
  resolveId: (id) => id,
  reload: async () => {},
  openMark: () => {},
  openNew: () => {}
}
export const MarksContext = createContext(NONE)

export function MarksProvider({ draftId, enabled, posts, flush, toast, children }) {
  const notify = (message, tone) => toast({ message, tone })
  const marks = useMarks(draftId, { enabled, posts, notify, flush })
  // `{ id, snapshot }` for a mark that exists (the snapshot keeps the dialog open when a poll drops the mark), `{ fresh }` for a new one.
  // `seq` keys the host, so a dialog opened over another one is a new dialog with its own state (a closed one is unmounted anyway).
  const [dialog, setDialog] = useState(null)
  const openMark = (id) => setDialog((open) => ({ id, snapshot: marks.marks.find((mark) => mark.id === marks.resolveId(id)), seq: (open?.seq ?? 0) + 1 }))
  const openNew = (fresh) => setDialog((open) => ({ fresh, seq: (open?.seq ?? 0) + 1 }))
  // Marks stopped being available (the flag, a lock, a conflict): the dialog closes and does not come back with them.
  if (!enabled && dialog) setDialog(null)
  const store = { ...marks, enabled, flush, openMark, openNew }
  return createElement(
    MarksContext.Provider,
    { value: store },
    createElement(Fragment, null, children, dialog && enabled && createElement(MarkDialogHost, { key: dialog.seq, store, dialog, posts, onClose: () => setDialog(null) }))
  )
}

export const useMarksContext = () => useContext(MarksContext)
