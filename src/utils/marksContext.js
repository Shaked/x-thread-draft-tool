import { createContext, createElement, useContext } from 'react'
import { useMarks } from './useMarks'

// The marks of the open draft for the editor's two modes (docs/plans/draft-marks.md 3.7). `MarksProvider` sits around the main panel of
// the draft screen and also carries the editor's `flush` (it saves pending edits), which the marks written from edit mode wait for.
// Outside a provider the answer is empty and every write does nothing.
const NOTHING = async () => ({ ok: false })
const NONE = {
  marks: [],
  loaded: false,
  flush: async () => true,
  create: () => {},
  grow: () => {},
  createNow: NOTHING,
  update: NOTHING,
  remove: NOTHING,
  resolveId: (id) => id,
  reload: async () => {}
}
export const MarksContext = createContext(NONE)

export function MarksProvider({ draftId, enabled, posts, flush, toast, children }) {
  const notify = (message, tone) => toast({ message, tone })
  const marks = useMarks(draftId, { enabled, posts, notify })
  return createElement(MarksContext.Provider, { value: { ...marks, flush } }, children)
}

export const useMarksContext = () => useContext(MarksContext)
