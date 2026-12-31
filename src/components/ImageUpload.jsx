import { useEffect, useRef, forwardRef, useImperativeHandle } from 'react'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Icon from '../ui/Icon'
import IconButton from '../ui/IconButton'
import { useViewAsReason } from '../utils/viewAs'
import { MAX_IMAGES } from '../utils/imageFiles'
import useImageFiles from './useImageFiles'
import './ImageUpload.css'

function Question({ ask, onConfirm, onCancel }) {
  const count = ask.files.length
  const box = useRef(null)
  useEffect(() => { box.current.scrollIntoView?.({ block: 'nearest', behavior: 'instant' }) }, [ask])
  const label = ask.all ? 'Add anyway' : `Add the first ${count === 1 ? 'one' : count}`
  return (
    <div ref={box} className="image-upload-question">
      <Banner tone="warning" role="alert" actions={
        <>
          {count > 0 && <Button size="sm" variant="primary" onClick={onConfirm}>{ask.options.replace ? 'Replace anyway' : label}</Button>}
          <Button size="sm" onClick={onCancel}>{count > 0 ? 'Cancel' : 'Close'}</Button>
        </>
      }>
        {ask.notes.join(' ')}
      </Banner>
    </div>
  )
}

function Failed({ rows, onRetry, onDiscard }) {
  if (rows.length === 0) return null
  return (
    <ul className="image-upload-failed" aria-label="Files not added">
      {rows.map((row) => (
        <li key={row.id}>
          <p role="alert"><bdi>{row.file.name}</bdi>: {row.message}</p>
          <Button size="sm" icon="sync" ariaLabel={`Retry ${row.file.name}`} onClick={() => onRetry(row)}>Retry</Button>
          <IconButton icon="close" label={`Discard ${row.file.name}`} onClick={() => onDiscard(row)} />
        </li>
      ))}
    </ul>
  )
}

/** The files of one post: picker, drop area, upload state, questions before a limit and files to try again. Shared by Edit and Mark mode. */
const ImageUpload = forwardRef(({ images = [], onAdd, onReplace, postId, open, dragging }, ref) => {
  const input = useRef(null)
  const replacing = useRef(null)
  const reason = useViewAsReason()
  const files = useImageFiles({ images, postId, onAdd, onReplace, off: Boolean(reason) })
  const canAddMore = images.length < MAX_IMAGES

  const pick = (target = null) => {
    if (reason || files.busy || (!target && !canAddMore)) return
    replacing.current = target
    input.current.multiple = !target
    input.current.click()
  }

  useImperativeHandle(ref, () => ({
    addFiles: (list, method = 'clipboard') => files.start(list, { method }),
    addImageFromUrl: files.addFromUrl,
    triggerFileSelect: () => pick(),
    replace: pick
  }))

  const handleChange = (event) => {
    const chosen = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (chosen.length > 0) files.start(chosen, { replace: replacing.current })
  }

  const handleKeyDown = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    pick()
  }

  return (
    <>
      <input ref={input} type="file" accept="image/*" multiple onChange={handleChange} hidden />
      {(files.busy || (canAddMore && (open || dragging))) && (
        <div
          className={`image-upload-area${dragging ? ' is-drag-active' : ''}${files.busy ? ' is-uploading' : ''}`}
          role="button"
          tabIndex={0}
          aria-disabled={files.busy || Boolean(reason)}
          onClick={() => pick()}
          onKeyDown={handleKeyDown}
        >
          {files.busy ? (
            <div className="image-upload-status" role="status" aria-live="polite">
              {files.fetching ? 'Fetching image…' : 'Uploading…'}
            </div>
          ) : (
            <div className="image-upload-prompt">
              <Icon name="image" size="lg" />
              <span>{reason ?? `Drag, paste or click to add images (${images.length} of ${MAX_IMAGES})`}</span>
            </div>
          )}
        </div>
      )}
      {files.ask && <Question ask={files.ask} onConfirm={files.confirm} onCancel={files.cancel} />}
      <Failed rows={files.failed} onRetry={files.retry} onDiscard={files.discard} />
      {files.error && <Banner tone="danger" role="alert">{files.error}</Banner>}
    </>
  )
})

ImageUpload.displayName = 'ImageUpload'

export default ImageUpload
