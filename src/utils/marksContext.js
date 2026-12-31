import { createContext, createElement, Fragment, useContext, useState } from 'react'
import { MarkDialogHost } from '../components/MarkDialog'
import { useMarks } from './useMarks'
import { useMediaRequests } from './useMediaRequests'
import useMarkUndo from './useMarkUndo'
import { useMarkGo } from './useMarkGo'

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
  notify: () => {},
  openNew: () => {}
}
export const MarksContext = createContext(NONE)

export function MarksProvider({ draftId, markerMode, enabled, posts, flush, toast, goOptions, children }) {
  const notify = (message, tone) => toast({ message, tone })
  const marks = useMarks(draftId, { enabled, posts, notify, flush, trackSaves: goOptions?.enabled })
  const requests = useMediaRequests(marks, posts, draftId, enabled)
  const [dialog, setDialog] = useState(null)
  const openMark = (id, { word } = {}) =>
    setDialog((open) => {
      const snapshot = marks.marks.find((mark) => mark.id === marks.resolveId(id))
      return { id, snapshot, ...(word && snapshot && { word, at: { start: snapshot.start, end: snapshot.end } }), seq: (open?.seq ?? 0) + 1 }
    })
  const openNew = (fresh) => setDialog((open) => ({ fresh, seq: (open?.seq ?? 0) + 1 }))
  if (!enabled && dialog) setDialog(null)
  const [panel, setPanel] = useState(null)
  const [placing, setPlacing] = useState(null)
  if (panel && !markerMode?.markMode) setPanel(null)
  if (placing && !(enabled && markerMode?.markMode)) setPlacing(null)
  const store = useMarkUndo({ ...marks, ...requests, enabled, markerMode, flush, openMark, openNew, notify, panel, setPanel, placing, setPlacing, posts, draftId }, draftId, enabled)
  const go = useMarkGo({ ...goOptions, draftId, active: markerMode?.markMode, store, dialog })
  return createElement(
    MarksContext.Provider,
    { value: { ...store, go } },
    createElement(Fragment, null, children, dialog && enabled && createElement(MarkDialogHost, { key: dialog.seq, store, dialog, posts, onClose: () => setDialog(null) }))
  )
}

export const useMarksContext = () => useContext(MarksContext)
