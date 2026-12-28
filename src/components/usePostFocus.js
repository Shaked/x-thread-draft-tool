import { useEffect, useLayoutEffect, useRef, useState } from 'react'

function postNode(root, id) {
  return Array.from(root.querySelectorAll('[data-thread-post]')).find((node) => node.dataset.threadPost === String(id))
}

function headerHeight(root) {
  const header = root.closest('.draft-editor')?.querySelector('.ui-page-header--sticky')
  return header && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0
}

function contentTop(root) {
  return headerHeight(root) + (root.querySelector('.thread-focus')?.offsetHeight ?? 0)
}

function keepFieldVisible(root) {
  const field = document.activeElement
  if (!root.contains(field) || !field.classList.contains('post-textarea')) return
  const viewport = window.visualViewport
  const bar = root.closest('.draft-editor')?.querySelector('.app-bar')
  const barTop = bar && getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : window.innerHeight
  const top = Math.max(contentTop(root), viewport?.offsetTop ?? 0)
  const bottom = Math.min(barTop, viewport ? viewport.offsetTop + viewport.height : window.innerHeight)
  const rect = field.getBoundingClientRect()
  if (rect.height > bottom - top) return
  const delta = Math.min(rect.top - top, 0) || Math.max(rect.bottom - bottom, 0)
  if (delta) window.scrollBy({ top: delta, behavior: 'instant' })
}

function placePost(root, { id, text, top, origin }) {
  const post = postNode(root, id)
  if (!post) return
  const field = post.querySelector('.post-textarea')
  const button = post.querySelector('.post-focus button')
  const control = text ? field : button ?? root.querySelector('.thread-focus button')
  if (text || !document.activeElement?.closest('.thread-focus button:enabled')) control?.focus({ preventScroll: true })
  const offset = origin ? field?.getBoundingClientRect().top : post.getBoundingClientRect().top
  const wanted = top ?? contentTop(root)
  if (offset !== undefined) window.scrollBy({ top: offset - wanted, behavior: 'instant' })
}

export function useThreadHeader(root) {
  useEffect(() => {
    const element = root.current
    const header = element.closest('.draft-editor')?.querySelector('.ui-page-header--sticky')
    if (!header || typeof ResizeObserver === 'undefined') return
    const size = () => element.style.setProperty('--thread-header', headerHeight(element) + 'px')
    size()
    const observer = new ResizeObserver(size)
    observer.observe(header)
    window.addEventListener('resize', size)
    return () => {
      window.removeEventListener('resize', size)
      observer.disconnect()
    }
  }, [root])
}

export default function usePostFocus(root, posts, locked) {
  const home = useRef(null)
  const pending = useRef(null)
  const wasTyping = useRef(false)
  const [current, setCurrent] = useState(null)
  const [focused, setFocused] = useState(null)
  const index = locked ? -1 : posts.findIndex((post) => post.id === focused)
  const single = index >= 0

  useLayoutEffect(() => {
    const element = root.current
    let frame
    const resize = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => keepFieldVisible(element))
    }
    window.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('resize', resize)
      window.visualViewport?.removeEventListener('resize', resize)
      cancelAnimationFrame(frame)
    }
  }, [root])

  useThreadHeader(root)

  useLayoutEffect(() => {
    if (!pending.current) return
    placePost(root.current, pending.current)
    pending.current = null
  })

  const open = (id, text = false) => {
    if (id === focused) return placePost(root.current, { id, text: true })
    if (!single) {
      const field = postNode(root.current, id)?.querySelector('.post-textarea')
      home.current = { id, top: field?.getBoundingClientRect().top, text: wasTyping.current }
    }
    pending.current = { id, text: text || wasTyping.current }
    setCurrent(id)
    setFocused(id)
  }

  const go = (id) => {
    if (single) return open(id)
    setCurrent(id)
    placePost(root.current, { id, text: true })
  }

  const back = () => {
    const origin = home.current?.id === focused
    pending.current = {
      id: focused,
      origin,
      top: origin ? home.current.top : undefined,
      text: document.activeElement?.classList.contains('post-textarea') || wasTyping.current || (origin && home.current.text)
    }
    setFocused(null)
  }

  const onFocus = (event) => {
    const id = event.target.closest('[data-thread-post]')?.dataset.threadPost
    if (id) setCurrent(id)
  }

  const onPointerDown = () => {
    wasTyping.current = document.activeElement?.classList.contains('post-textarea') ?? false
  }

  const onKeyDown = (event) => {
    if (event.key === 'Tab') wasTyping.current = false
    if (single && event.key === 'Escape' && !event.defaultPrevented && !event.target.closest('[role="dialog"], [role="menu"], .toolbar-actions')) {
      event.preventDefault()
      back()
    }
  }

  return {
    single, index, open, back, go,
    active: single ? focused : current ?? posts[0]?.id,
    events: { onFocusCapture: onFocus, onPointerDownCapture: onPointerDown, onKeyDown }
  }
}
