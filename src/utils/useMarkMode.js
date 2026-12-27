import { useState } from 'react'
import { isLockedDraft } from './lockedDrafts'
import { TEXT_KIND_IDS, isCustomKind } from './markKinds'
import { useCustomKinds, useLoadMarkers } from './customKinds'

// The editor's mode (docs/plans/draft-marks.md 3.1): `edit` or `mark`, and the colour chosen in mark mode. Both are remembered on this device.
export const MODE_KEY = 'xt-draft-mode'
export const KIND_KEY = 'xt-mark-kind'
const FIRST_KIND = TEXT_KIND_IDS[0]

// Storage can be blocked (private mode): the choice then holds for this page only.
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
    // See above.
  }
}

/**
 * Whether mark features show at all: the flag is on for this account, the draft is open, not locked and not published, and the screen
 * is not a copy kept in this browser (`fromCache`: it may hold edits that were never saved). Without a session (`user` is null) there is
 * no flag, so this is false too. Otherwise nothing of marks shows.
 */
export const marksAvailable = ({ user, draft, published, fromCache = false }) =>
  user?.flags?.marks === 'on' && Boolean(draft) && !isLockedDraft(draft) && !published && !fromCache

/**
 * The mode of the draft screen. `flush()` saves pending edits first (true, or anything else: not saved); `onFail()` tells the person.
 * `conflict` is truthy while the conflict banner is open. Entering waits for the save, so mark mode shows saved text. A stored `mark` is
 * ignored while mark features are not available, and a conflict that opens puts the screen back in edit mode.
 */
export function useMarkMode({ user, draft, published, fromCache, conflict, flush, onFail }) {
  const available = marksAvailable({ user, draft, published, fromCache })
  const [mode, setMode] = useState(() => (readStored(MODE_KEY) === 'mark' ? 'mark' : 'edit'))
  const [entering, setEntering] = useState(false)
  const [kind, setKindState] = useState(() => {
    const stored = readStored(KIND_KEY)
    return TEXT_KIND_IDS.includes(stored) || isCustomKind(stored) ? stored : FIRST_KIND
  })
  const inConflict = Boolean(conflict)
  // The finger brush and "Remove word" (brush plan 3.1): the flag `mark_brush`, on top of mark features being available.
  const brush = available && user?.flags?.mark_brush === 'on'
  // Images, the embedded post and requests in mark mode (docs/plans/mark-media.md 3.1): the flag `mark_media`, on top of mark features.
  const media = available && user?.flags?.mark_media === 'on'
  // The account's markers (docs/plans/mark-kinds.md 3.2): the flag `mark_kinds`. A chosen marker that is gone falls back to the first colour.
  useLoadMarkers(available && user?.flags?.mark_kinds === 'on')
  const custom = useCustomKinds()
  const textKinds = [...TEXT_KIND_IDS, ...custom.filter((one) => one.targets.includes('text')).map((one) => one.id)]

  // A conflict that opens puts the screen back in edit mode (state adjusted while rendering, not in an effect).
  const [wasConflict, setWasConflict] = useState(inConflict)
  if (wasConflict !== inConflict) {
    setWasConflict(inConflict)
    if (inConflict) setMode('edit')
  }

  async function enter() {
    if (!available || entering || inConflict) return
    setEntering(true)
    try {
      if ((await flush()) !== true) return onFail()
      writeStored(MODE_KEY, 'mark')
      setMode('mark')
    } catch {
      onFail()
    } finally {
      setEntering(false)
    }
    return undefined
  }

  function leave() {
    writeStored(MODE_KEY, 'edit')
    setMode('edit')
  }

  function setKind(next) {
    if (!textKinds.includes(next)) return
    writeStored(KIND_KEY, next)
    setKindState(next)
  }

  return { available, brush, media, markMode: mode === 'mark' && available && !inConflict, entering, enter, leave, kind: textKinds.includes(kind) ? kind : FIRST_KIND, setKind }
}
