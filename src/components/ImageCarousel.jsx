import { displayImageUrl } from '../utils/image-src'
import { useEffect, useRef, useState } from 'react'
import { downloadImage, useOpenedImage } from '../utils/lockedImages'
import IconButton from '../ui/IconButton'
import './ImageCarousel.css'

// The image carousel for one post's images. Moved out of PostBox.jsx (plan Task 10); the behaviour is the same:
// next and previous (wrapping), one dot per image, remove the shown image, and a counter. In a locked draft (#398) `sealed`
// is its id: the file is opened in this browser and drawn on a canvas (no address of it is put in the page), and Download
// gives the plain file.
export default function ImageCarousel({ images, imageIndex, readOnly, copied, onCopy, onRemoveCurrent, onPrev, onNext, onSelect, sealed = false, postId }) {
  const img = images[imageIndex]
  const storedUrl = typeof img === 'string' ? img : img.url
  const opened = useOpenedImage(sealed, postId, sealed ? storedUrl : null)
  const imageUrl = displayImageUrl(typeof img === 'string' ? img : img.url)
  const many = images.length > 1

  return (
    <div className="image-carousel">
      <div className="image-carousel-frame">
        {sealed ? <SealedPicture opened={opened} label={`Preview ${imageIndex + 1}`} /> : (
        <img
          src={imageUrl}
          alt={`Preview ${imageIndex + 1}`}
          className="image-carousel-image"
          loading="lazy"
          decoding="async"
        />
        )}

        <div className="image-carousel-remove">
          {sealed ? (
            <IconButton icon="export" label="Download image" disabled={!opened.blob} onClick={() => downloadImage(opened.blob, `image-${imageIndex + 1}`)} />
          ) : (
            <IconButton icon={copied ? 'check' : 'copy'} label="Copy image" onClick={onCopy} />
          )}
          {!readOnly && <IconButton icon="trash" variant="danger" label="Remove image" onClick={onRemoveCurrent} />}
          <span className="image-carousel-status" role="status" aria-live="polite">{copied ? 'Copied' : ''}</span>
        </div>

        {many && (
          <>
            <div className="image-carousel-nav image-carousel-nav--prev">
              <IconButton icon="prev" mirror label="Previous image" onClick={onPrev} />
            </div>
            <div className="image-carousel-nav image-carousel-nav--next">
              <IconButton icon="next" mirror label="Next image" onClick={onNext} />
            </div>
          </>
        )}
      </div>

      {many && (
        <div className="image-carousel-footer">
          <div className="image-carousel-dots">
            {images.map((_, idx) => (
              <button
                key={idx}
                type="button"
                className={`image-carousel-dot${idx === imageIndex ? ' is-active' : ''}`}
                title={`Image ${idx + 1}`}
                aria-label={`Image ${idx + 1}`}
                aria-current={idx === imageIndex ? 'true' : undefined}
                onClick={() => onSelect(idx)}
              >
                <span className="image-carousel-dot-mark" aria-hidden="true" />
              </button>
            ))}
          </div>
          <span className="image-carousel-counter">
            <bdi>{imageIndex + 1} / {images.length}</bdi>
          </span>
        </div>
      )}
    </div>
  )
}

// A locked draft's picture (#398): the opened file on a canvas, or a fixed sentence while it opens or when it does not.
function SealedPicture({ opened, label }) {
  if (opened.blob) return <OpenedImage blob={opened.blob} label={label} />
  return <p className="image-carousel-image" role="status">{opened.failed ? NOT_OPEN : 'Opening image…'}</p>
}

const MAX_SIDE = 2048
const NOT_OPEN = 'This image does not open with your key.'

/** The canvas size for a picture: at most 2048 px on the longer side, the same shape, never larger than the picture. */
export function fitSize(width, height, max = MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// An opened image of a locked draft (#398), drawn from its Blob on a canvas at most 2048 px on its longer side (an image the
// server sealed is not resized and may be very large). A picture that does not decode shows the fixed sentence. When it goes
// away the canvas is emptied, so no opened pixels stay in the page. Download saves the original file, not the canvas.
function OpenedImage({ blob, label }) {
  const canvas = useRef(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    const decode = typeof createImageBitmap === 'function' ? createImageBitmap(blob) : Promise.reject(new Error('no decoder'))
    decode.then((bitmap) => {
      const el = canvas.current
      if (!live || !el) return bitmap.close?.()
      const { width, height } = fitSize(bitmap.width, bitmap.height)
      el.width = width
      el.height = height
      el.getContext('2d')?.drawImage(bitmap, 0, 0, width, height)
      bitmap.close?.() // the canvas holds the pixels now
    }, () => live && setFailed(true))
    const el = canvas.current
    return () => {
      live = false
      if (el) {
        el.width = 0
        el.height = 0
      }
    }
  }, [blob])
  if (failed) return <p className="image-carousel-image" role="status">{NOT_OPEN}</p>
  return <canvas ref={canvas} role="img" aria-label={label} className="image-carousel-image" />
}
