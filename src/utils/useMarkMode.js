import { useState } from 'react'
import { isLockedDraft } from './lockedDrafts'
import { TEXT_KIND_IDS, isCustomKind, kindsFor } from './markKinds'
import { useCustomKinds, useLoadMarkers } from './customKinds'

export const MODE_KEY = 'xt-draft-mode'
export const KIND_KEY = 'xt-mark-kind'
const FIRST_KIND = TEXT_KIND_IDS[0]

function readStored(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStored(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    return
  }
}

export const marksAvailable = ({ user, draft, published, fromCache = false }) =>
  user?.flags?.marks === 'on' && Boolean(draft) && !isLockedDraft(draft) && !published && !fromCache

export function useMarkMode({ user, viewAs, draft, published, fromCache, conflict, flush, onFail }) {
  const available = !viewAs && marksAvailable({ user, draft, published, fromCache })
  const [mode, setMode] = useState(() => (readStored(MODE_KEY) === 'mark' ? 'mark' : 'edit'))
  const [entering, setEntering] = useState(false)
  const [kind, setKindState] = useState(() => {
    const stored = readStored(KIND_KEY)
    return stored === 'free-note' || TEXT_KIND_IDS.includes(stored) || isCustomKind(stored) ? stored : FIRST_KIND
  })
  const inConflict = Boolean(conflict)
  const brush = available && user?.flags?.mark_brush === 'on'
  const media = available && user?.flags?.mark_media === 'on'
  const markerAccess = available && user?.flags?.mark_kinds === 'on'
  const catalog = useLoadMarkers(markerAccess, user?.id)
  const custom = useCustomKinds()
  const textKinds = kindsFor('text', custom)
  const chosen = textKinds.find(one => one.id === kind || one.slot === kind || one.marker_id === kind)
  const activeKind = kind === 'free-note' ? 'note' : chosen?.id ?? textKinds[0].id

  const [wasConflict, setWasConflict] = useState(inConflict)
  if (wasConflict !== inConflict) {
    setWasConflict(inConflict)
    if (inConflict) setMode('edit')
  }

  async function enter() {
    if (!available || entering || inConflict) return false
    setEntering(true)
    try {
      if ((await flush()) !== true) {
        onFail()
        return false
      }
      writeStored(MODE_KEY, 'mark')
      setMode('mark')
      return true
    } catch {
      onFail()
      return false
    } finally {
      setEntering(false)
    }
  }

  function leave() {
    writeStored(MODE_KEY, 'edit')
    setMode('edit')
  }

  function setKind(next, added) {
    const selected = textKinds.find(one => one.id === next)
    if (!selected && next !== 'note' && added?.kind !== next) return
    const key = selected?.slot ?? selected?.marker_id ?? added?.id ?? (next === 'note' && !selected ? 'free-note' : next)
    writeStored(KIND_KEY, key)
    setKindState(key)
  }

  return { available, brush, media, catalog, markMode: mode === 'mark' && available && !inConflict, entering, enter, leave, kind: activeKind, setKind }
}
