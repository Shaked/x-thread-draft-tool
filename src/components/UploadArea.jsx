import { useRef, useState } from 'react'
import Button from '../ui/Button'
import './UploadArea.css'

export default function UploadArea({ busy, remaining, thumbs, onFiles }) {
  const [dragActive, setDragActive] = useState(false)
  const inputRef = useRef(null)
  const drag = (event) => {
    event.preventDefault()
    setDragActive(event.type === 'dragenter' || event.type === 'dragover')
  }
  return (
    <>
      {remaining > 0 && (
        <div
          className={`upload-drop${dragActive ? ' is-drag-active' : ''}`}
          onDragEnter={drag}
          onDragLeave={drag}
          onDragOver={drag}
          onDrop={(event) => {
            drag(event)
            onFiles(event.dataTransfer.files)
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            aria-label="Choose images"
            onChange={(event) => {
              onFiles(event.target.files)
              event.target.value = ''
            }}
          />
          <Button variant="primary" icon="image" onClick={() => inputRef.current?.click()} loading={busy} loadingLabel="Uploading…">Add images</Button>
          <p>Drag or paste images up to 4 MB each.</p>
        </div>
      )}
      <div role="status">
        {busy && 'Uploading… '}
        {thumbs.length > 0 && `${thumbs.length} uploaded `}
        {remaining > 0 && (thumbs.length ? `(${remaining} left)` : `${remaining} ${remaining === 1 ? 'slot' : 'slots'} left`)}
      </div>
      {thumbs.length > 0 && (
        <div className="upload-thumbs">
          {thumbs.map((src) => <img key={src} src={src} alt="Uploaded" />)}
        </div>
      )}
    </>
  )
}
