import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { markersApi } from './api'
import { isCustomKind, kindOfMarker, kindsFor, markKindOf } from './markKinds'

let markers = []
let custom = []
let owner = Symbol()
const scope = () => owner
const listeners = new Set()
const subscribe = listener => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const current = () => custom
const definitions = () => markers

function publish(list) {
  markers = list.filter(one => !one.removed)
  custom = markers.map(kindOfMarker)
  for (const listener of listeners) listener()
}

export function setMarkers(list) {
  owner = Symbol()
  publish(list)
}

export function useToolbarAddition() {
  const active = useSyncExternalStore(subscribe, scope, scope)
  return marker => {
    if (active !== owner) return false
    publish([...markers.filter(one => one.id !== marker.id), marker])
    return true
  }
}

export const useCustomKinds = () => useSyncExternalStore(subscribe, current, current)
export const useMarkerDefinitions = () => useSyncExternalStore(subscribe, definitions, definitions)

const UNKNOWN = { label: 'Removed marker', short: 'Removed marker', underline: 'custom', targets: [], custom: true }

export function useKinds() {
  const list = useCustomKinds()
  return {
    kindOf: (id, snapshot) => {
      if (snapshot && (snapshot.kind ?? snapshot.id) === id) return kindOfMarker(snapshot)
      return markKindOf(id, list) ?? (isCustomKind(id) ? { ...UNKNOWN, id } : undefined)
    },
    kindsFor: target => kindsFor(target, list)
  }
}

export function useLoadMarkers(enabled, userId) {
  const [loaded, setLoaded] = useState(null)
  const [attempt, retry] = useState(0)
  useLayoutEffect(() => {
    setMarkers([])
    if (!enabled) return
    let active = true
    markersApi.list().then(
      data => {
        if (!active) return
        setMarkers(data.markers ?? [])
        setLoaded({ userId, attempt, ok: true })
      },
      () => {
        if (active) setLoaded({ userId, attempt, ok: false })
      }
    )
    return () => {
      active = false
      setMarkers([])
    }
  }, [enabled, userId, attempt])
  const ready = loaded?.userId === userId && loaded?.attempt === attempt
  return { loading: enabled && !ready, ready: enabled && ready && loaded.ok, failed: enabled && ready && !loaded.ok, retry: () => retry(n => n + 1) }
}
