import { displayImageUrl } from '../utils/image-src'
import { useEffect, useRef } from 'react'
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
  const many = images.length > 1

  return (
    <div className="image-carousel">
      <div className="image-carousel-frame">
        {!sealed && (
          <img
            src={displayImageUrl(storedUrl)}
            alt={`Preview ${imageIndex + 1}`}
            className="image-carousel-image"
            loading="lazy"
            decoding="async"
          />
        )}
        {sealed && opened.blob && <OpenedImage blob={opened.blob} label={`Preview ${imageIndex + 1}`} />}
        {sealed && !opened.blob && (
          <p className="image-carousel-image" role="status">{opened.failed ? 'This image does not open with your key.' : 'Opening image…'}</p>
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

// An opened image of a locked draft (#398), drawn from its Blob on a canvas.
function OpenedImage({ blob, label }) {
  const canvas = useRef(null)
  useEffect(() => {
    let live = true
    if (typeof createImageBitmap !== 'function') return undefined
    createImageBitmap(blob).then((bitmap) => {
      const el = canvas.current
      if (live && el) {
        el.width = bitmap.width
        el.height = bitmap.height
        el.getContext('2d')?.drawImage(bitmap, 0, 0)
      }
      bitmap.close()
    }, () => {})
    return () => { live = false }
  }, [blob])
  return <canvas ref={canvas} role="img" aria-label={label} className="image-carousel-image" />
}
