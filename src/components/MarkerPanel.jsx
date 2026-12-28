import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMarkerDefinitions, useToolbarAddition } from '../utils/customKinds'
import Stack from '../ui/Stack'
import MarkerEditor from './MarkerEditor'
import './MarkerPanel.css'

export default function MarkerPanel({ title, ariaLabel = title, onClose, children }) {
  const panel = useRef(null)
  const [host] = useState(() => Object.assign(document.createElement('div'), { className: 'marker-panel-host' }))
  useLayoutEffect(() => {
    const parent = document.querySelector('[data-marker-tools]') ?? document.body
    if (host.parentNode !== parent) parent.append(host)
  })
  useLayoutEffect(() => () => host.remove(), [host])
  useLayoutEffect(() => {
    const node = panel.current
    const trigger = document.activeElement
    const viewport = window.visualViewport
    const size = () => {
      if (!viewport) return
      node.style.setProperty('--marker-height', viewport.height + 'px')
      node.style.setProperty('--marker-offset', Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px')
    }
    size()
    viewport?.addEventListener('resize', size)
    viewport?.addEventListener('scroll', size)
    return () => {
      viewport?.removeEventListener('resize', size)
      viewport?.removeEventListener('scroll', size)
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    const node = panel.current
    const previous = node.dataset.step
    node.dataset.step = ariaLabel
    node.scrollTop = 0
    const action = previous && node.querySelector('[data-add-marker] button')
    const target = action || node
    target.focus({ preventScroll: true })
  }, [ariaLabel])

  const escape = event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (!panel.current.querySelector('form[aria-busy="true"]')) onClose()
  }
  return createPortal(
    <aside className="marker-panel" aria-label={ariaLabel} ref={panel} tabIndex={-1} onKeyDown={escape}>
      <Stack gap={3}>
        {title && <h2>{title}</h2>}
        {children}
      </Stack>
    </aside>,
    host
  )
}

export function QuickMarker({ note = '', target = 'text', onApply, onCancel, children }) {
  const markers = useMarkerDefinitions()
  const addToToolbar = useToolbarAddition()
  const full = markers.filter(one => !one.slot).length >= 20
  const save = async marker => {
    if (!addToToolbar(marker)) return
    await onApply(marker)
  }
  return (
    <MarkerEditor
      markers={markers}
      quick
      initial={{ ask: note, targets: [target] }}
      reason={full ? 'You have 20 custom markers. Remove one on the Markers page first.' : undefined}
      onSaved={save}
      onCancel={onCancel}
    >
      {children}
    </MarkerEditor>
  )
}
