import { useCallback, useLayoutEffect, useRef, useState } from 'react'

export function usePostChange(post, onChange, locked) {
  const current = useRef(null)
  useLayoutEffect(() => {
    current.current = locked ? null : { post, onChange }
    return () => { current.current = null }
  }, [post, onChange, locked])

  return useCallback((update) => {
    const latest = current.current
    if (!latest) return
    const changes = typeof update === 'function' ? update(latest.post) : update
    latest.post = { ...latest.post, ...changes }
    latest.onChange(latest.post)
  }, [])
}

const hasFiles = (event) => Array.from(event.dataTransfer.types ?? []).includes('Files') || event.dataTransfer.files?.length

export default function usePostImages(upload, change, locked, count) {
  const [open, setOpen] = useState(false)
  const [dragging, setDragging] = useState(false)

  const choose = () => {
    if (locked || count >= 4) return
    setOpen(!open)
    if (!open) upload.current?.triggerFileSelect()
  }

  const add = (images) => {
    setOpen(false)
    change((post) => ({ images: [...(post.images ?? []), ...images].slice(0, 4) }))
  }

  const over = (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    if (!locked && count < 4) setDragging(true)
  }

  const leave = (event) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
  }

  const drop = (event) => {
    setDragging(false)
    if (!hasFiles(event)) return
    event.preventDefault()
    if (!locked && count < 4 && event.dataTransfer.files.length) {
      upload.current?.addFiles(event.dataTransfer.files, 'file')
    }
  }

  return { open, dragging, choose, add, events: { onDragEnter: over, onDragOver: over, onDragLeave: leave, onDrop: drop } }
}
