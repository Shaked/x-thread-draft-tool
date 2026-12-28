import { useState, useRef, forwardRef, useImperativeHandle, useContext } from 'react'
import { useParams } from 'react-router-dom'
import { uploadImage, uploadImageFromUrl } from '../utils/images'
import { beginUpload, endUpload } from '../utils/pendingUploads'
import { compressImage } from '../utils/compressImage'
import Banner from '../ui/Banner'
import Icon from '../ui/Icon'
import { useViewAsReason } from '../utils/viewAs'
import { LockedDraftContext } from '../utils/lockedDrafts'
import { uploadSealedImage } from '../utils/lockedImages'
import './ImageUpload.css'

const MAX_IMAGES = 4
const MAX_FILE_SIZE = 5 * 1024 * 1024
const NOT_LOGGED_IN = 'You must be logged in to upload images'

const uploadErrorMessage = (err) => (err.status === 401 ? NOT_LOGGED_IN : err.message || 'Failed to upload images')

const ImageUpload = forwardRef(({ images = [], onAdd, postId, open, dragging }, ref) => {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState(null)
  const [urlLoading, setUrlLoading] = useState(false)
  const fileInputRef = useRef(null)
  const { id: draftId } = useParams()
  const reason = useViewAsReason()
  const lockedDraftId = useContext(LockedDraftContext)

  const canAddMore = images.length < MAX_IMAGES

  const handleFiles = async (files, uploadMethod = 'file') => {
    if (reason) return
    setError(null)

    const fileArray = Array.from(files)
    const remainingSlots = MAX_IMAGES - images.length

    if (fileArray.length > remainingSlots) {
      setError(`You can only upload ${remainingSlots} more image(s)`)
      return
    }

    for (const file of fileArray) {
      if (!file.type.startsWith('image/')) {
        setError('Only image files are allowed')
        return
      }
      if (file.size > MAX_FILE_SIZE) {
        setError('Image size must be less than 5MB')
        return
      }
    }

    setUploading(true)
    beginUpload()

    try {
      const uploadPromises = fileArray.map(async (file) => {
        const compressedFile = await compressImage(file)
        const url = lockedDraftId
          ? await uploadSealedImage(compressedFile, lockedDraftId, postId)
          : await uploadImage(compressedFile, draftId || 'temp')
        return {
          url,
          uploadMethod
        }
      })

      const imageObjects = await Promise.all(uploadPromises)
      onAdd(imageObjects)
    } catch (err) {
      setError(uploadErrorMessage(err))
    } finally {
      endUpload()
      setUploading(false)
    }
  }

  const handleImageFromUrl = async (imageUrl) => {
    setError(null)
    const remainingSlots = MAX_IMAGES - images.length

    if (remainingSlots <= 0) {
      const errorMsg = 'Maximum 4 images reached'
      setError(errorMsg)
      return null
    }

    setUrlLoading(true)
    beginUpload()

    try {
      const imageObject = await uploadImageFromUrl(imageUrl, draftId || 'temp')
      onAdd([imageObject])
      return imageObject
    } catch (err) {
      const errorMsg = err.status === 401 ? NOT_LOGGED_IN : err.message || 'Failed to fetch image from URL'
      setError(`${errorMsg} - URL: ${imageUrl.substring(0, 50)}...`)

      setTimeout(() => setError(null), 5000)

      return null
    } finally {
      endUpload()
      setUrlLoading(false)
    }
  }

  useImperativeHandle(ref, () => ({
    addFiles: (files, method = 'clipboard') => handleFiles(files, method),
    addImageFromUrl: (url) => (reason ? undefined : handleImageFromUrl(url)),
    triggerFileSelect: () => handleClick()
  }))

  const handleChange = (e) => {
    const files = e.target.files
    if (files && files.length > 0) {
      handleFiles(files)
      e.target.value = ''
    }
  }

  const handleClick = () => {
    if (canAddMore && !uploading && !urlLoading && !reason) {
      fileInputRef.current?.click()
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleClick()
    }
  }

  if (!canAddMore) return null
  const busy = uploading || urlLoading
  const visible = open || dragging || busy

  return (
    <>
      <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleChange} hidden />
      {visible && (
        <div
          className={`image-upload-area${dragging ? ' is-drag-active' : ''}${busy ? ' is-uploading' : ''}`}
          role="button"
          tabIndex={0}
          aria-disabled={busy || Boolean(reason)}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
        >
          {busy ? (
            <div className="image-upload-status" role="status" aria-live="polite">
              {uploading ? 'Uploading…' : 'Fetching image…'}
            </div>
          ) : (
            <div className="image-upload-prompt">
              <Icon name="image" size="lg" />
              <span>{reason ?? `Drag, paste or click to add images (${images.length} of ${MAX_IMAGES})`}</span>
            </div>
          )}
        </div>
      )}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </>
  )
})

ImageUpload.displayName = 'ImageUpload'

export default ImageUpload
