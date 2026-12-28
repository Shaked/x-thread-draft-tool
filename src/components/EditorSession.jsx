import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MarkWordsButton } from './MarkToolbar'

const postOf = node => node?.closest?.('[data-thread-post]')
const writingField = node => node?.matches?.('textarea.post-textarea')

function geometry(root) {
  const editor = root.closest('.draft-editor')
  const header = editor?.querySelector('.ui-page-header')
  const top = Math.max(0, header?.getBoundingClientRect().bottom ?? 0)
  const bar = editor?.querySelector('.app-bar')
  const bottom = bar && getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : window.innerHeight
  return { top, bottom }
}

function bookmark(root, last) {
  const { top, bottom } = geometry(root)
  const fields = Array.from(root.querySelectorAll('.post-textarea'))
  const visible = fields.filter(node => {
    const box = node.getBoundingClientRect()
    return box.height && box.bottom > top && box.top < bottom
  })
  const field = visible.includes(last) ? last : visible[0] ?? (fields.includes(last) && last.getBoundingClientRect().height ? last : null)
  if (!field) return { y: window.scrollY }
  return {
    id: postOf(field)?.dataset.threadPost,
    top: field.getBoundingClientRect().top,
    start: field.selectionStart,
    end: field.selectionEnd,
    direction: field.selectionDirection,
    focused: field === last,
    y: window.scrollY
  }
}

function position(root, saved, marking) {
  if (!saved) return
  const node = Array.from(root.querySelectorAll(marking ? '[data-post]' : '[data-thread-post]'))
    .find(post => (post.dataset.post ?? post.dataset.threadPost) === saved.id)
  const field = node?.querySelector(marking ? '.marked-text' : '.post-textarea')
  if (!field) {
    if (!marking && saved.y !== window.scrollY) window.scrollTo({ top: saved.y, behavior: 'instant' })
    return
  }
  const { top, bottom } = geometry(root)
  if (!marking && saved.focused) {
    field.focus({ preventScroll: true })
    field.setSelectionRange(saved.start, saved.end, saved.direction)
  }
  const rect = field.getBoundingClientRect()
  const wanted = Math.max(top, Math.min(saved.top, bottom - Math.min(rect.height, bottom - top)))
  if (Math.abs(rect.top - wanted) > 0.5) window.scrollBy({ top: rect.top - wanted, behavior: 'instant' })
}

export default function EditorSession({ mode, swapping, conflict, lockButton, children, reading }) {
  const [host] = useState(() => document.createElement('div'))
  const [visited, setVisited] = useState(!mode.markMode)
  const root = useRef(null)
  const slot = useRef(null)
  const field = useRef(null)
  const saved = useRef(null)
  if (!visited && !mode.markMode) setVisited(true)

  useLayoutEffect(() => {
    if (!mode.markMode) slot.current.appendChild(host)
    position(root.current, saved.current, mode.markMode)
    if (!mode.markMode) saved.current = null
    return () => { host.remove() }
  }, [host, mode.markMode])

  async function enter() {
    const place = bookmark(root.current, field.current)
    saved.current = place
    const entered = await mode.enter()
    if (entered === false && root.current && saved.current === place) {
      position(root.current, place, false)
      saved.current = null
    }
  }

  function remember(event) {
    if (writingField(event.target)) field.current = event.target
  }

  return (
    <div ref={root} className="editor-session" onFocusCapture={remember}>
      {mode.markMode ? reading : (
        <>
          <div className="editor-tools">
            {mode.available && <MarkWordsButton onClick={enter} loading={mode.entering} disabled={swapping} conflict={conflict} />}
            {lockButton}
          </div>
          <div className="editor-session__slot" ref={slot} />
        </>
      )}
      {visited && createPortal(children, host)}
    </div>
  )
}
