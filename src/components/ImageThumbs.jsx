import Icon from '../ui/Icon'
import { imageUrlOf } from '../utils/clipboard'
import { imageSrcOf } from '../utils/image-src'
import { MAX_IMAGES } from '../utils/imageFiles'
import './ImageThumbs.css'

/**
 * A post's images in their order, one 48 px button each, then a button that adds more and how many of the 4 are used.
 * A locked draft's files are only opened one at a time, so `sealed` shows their numbers.
 */
export default function ImageThumbs({ images, selected, onSelect, sealed = false, label, nameOf, countOf, onAdd, addLabel }) {
  const adding = onAdd && images.length < MAX_IMAGES
  return (
    <div className="image-thumbs">
      <ul aria-label={label}>
        {images.map((image, index) => {
          const count = countOf?.(index) ?? 0
          return (
            <li key={`${index}-${imageUrlOf(image)}`}>
              <button type="button" className="image-thumbs__item" aria-pressed={index === selected} aria-label={nameOf(index)} title={`Image ${index + 1}`} onClick={() => onSelect(index)}>
                {sealed ? <span aria-hidden="true">{index + 1}</span> : <img src={imageSrcOf(imageUrlOf(image))} alt="" loading="lazy" decoding="async" />}
                {count > 0 && <span className="mark-media__check" aria-hidden="true">{count}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {adding && (
        <button type="button" className="image-thumbs__item image-thumbs__item--add" aria-label={addLabel} title={addLabel} onClick={onAdd}>
          <Icon name="plus" />
        </button>
      )}
      <span className="image-thumbs__count">{images.length} of {MAX_IMAGES}</span>
    </div>
  )
}
