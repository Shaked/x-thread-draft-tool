import { useEffect, useSyncExternalStore } from 'react'
import { markersApi } from './api'
import { isCustomKind, kindOfMarker, kindsFor, markKindOf } from './markKinds'

// The account's markers (#1148, docs/plans/mark-kinds.md 3.2) as mark kinds, for every part of the editor that names or offers a kind. One
// list for the page: the editor loads it while the flag `mark_kinds` is on, and the Markers page sets it after each change.
let custom = []
const listeners = new Set()
const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const current = () => custom

/** Sets the markers (as GET /api/mark-kinds lists them). */
export function setMarkers(markers) {
  custom = markers.filter((one) => !one.removed).map(kindOfMarker)
  for (const listener of listeners) listener()
}

export const useCustomKinds = () => useSyncExternalStore(subscribe, current, current)

// A mark whose marker was removed, or is not loaded (the flag is off): it keeps the markers' colour, and its label says so.
const UNKNOWN = { label: 'Removed marker', short: 'Removed marker', underline: 'custom', targets: [], custom: true }

/** `kindOf(id)` and `kindsFor(target)` with the account's markers. `kindOf` names a marker that is not in the list too. */
export function useKinds() {
  const list = useCustomKinds()
  return {
    kindOf: (id) => markKindOf(id, list) ?? (isCustomKind(id) ? { ...UNKNOWN, id } : undefined),
    kindsFor: (target) => kindsFor(target, list)
  }
}

/** Loads the markers while `enabled`, and drops them when it turns off; a failed load leaves the fixed kinds only. */
export function useLoadMarkers(enabled) {
  useEffect(() => {
    if (!enabled) {
      if (custom.length > 0) setMarkers([])
      return undefined
    }
    let gone = false
    markersApi.list().then(
      (data) => {
        if (!gone) setMarkers(data.markers ?? [])
      },
      () => {}
    )
    return () => {
      gone = true
    }
  }, [enabled])
}
