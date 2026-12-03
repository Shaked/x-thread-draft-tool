import { displayImageUrl } from '../utils/image-src'
import { downloadImage, useOpenedImage } from '../utils/lockedImages'
import IconButton from '../ui/IconButton'
import './ImageCarousel.css'

// The image carousel for one post's images. Moved out of PostBox.jsx (plan Task 10); the behaviour is the same:
// next and previous (wrapping), one dot per image, remove the shown image, and a counter. In a locked draft (#398) `sealed`
// is its id: the file is opened in this browser and shown from a `blob:` address, and Download gives the plain file.
export default function ImageCarousel({ images, imageIndex, readOnly, copied, onCopy, onRemoveCurrent, onPrev, onNext, onSelect, sealed = false, postId }) {
  const img = images[imageIndex]
  const storedUrl = typeof img === 'string' ? img : img.url
  const opened = useOpenedImage(sealed, postId, sealed ? storedUrl : null)
  const imageUrl = sealed ? opened.src : displayImageUrl(storedUrl)
  const many = images.length > 1

  return (
    <div className="image-carousel">
      <div className="image-carousel-frame">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={`Preview ${imageIndex + 1}`}
            className="image-carousel-image"
            loading="lazy"
            decoding="async"
          />
        ) : (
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
