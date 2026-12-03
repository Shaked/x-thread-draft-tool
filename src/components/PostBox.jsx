import { useState, useRef, useEffect, useContext, lazy, Suspense } from 'react'
import ImageUpload from './ImageUpload'
import ImageCarousel from './ImageCarousel'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Count from '../ui/Count'
import IconButton from '../ui/IconButton'
import { useViewAs, viewAsReason } from '../utils/viewAs'
import Input from '../ui/Input'
import LoadBoundary from '../ui/LoadBoundary'
import { xLength } from '../utils/xLength.js'
import { usePostCopy } from '../utils/useCopied.js'
import PostCopyMenu from './PostCopyMenu'
import LongPostNotice from './LongPostNotice'
import { LOCKED_IMAGES_REASON, LockedDraftContext } from '../utils/lockedDrafts.js'
import './PostBox.css'

const EmojiPicker = lazy(() => import('./EmojiPicker'))
const TweetEmbed = lazy(() => import('./TweetEmbed'))

const MAX_CHARS = 280
const IMAGE_URL_REGEX = /https?:\/\/[^\s]+?\.(jpg|jpeg|png|gif|webp|bmp|svg)(\?[^\s]*)?/gi

export default function PostBox({ post, index, totalPosts, onChange, onRemove, readOnly = false, dragHandleProps }) {
  const viewAs = useViewAs()
  const reason = viewAsReason(viewAs)
  const locked = isLocked(readOnly, viewAs)
  // A locked draft (#398 part 1): its images are sealed files, so they are neither shown nor added here yet.
  const sealedImages = useContext(LockedDraftContext)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [showEmbedInput, setShowEmbedInput] = useState(false)
  const [detectingUrls, setDetectingUrls] = useState(false)
  const [currentImageIndex, setCurrentImageIndex] = useState(0)
  const [embedVisible, setEmbedVisible] = useState(false)
  const embedShown = embedVisible || typeof IntersectionObserver === 'undefined'
  const textareaRef = useRef(null)
  const imageUploadRef = useRef(null)
  const urlDetectionTimeoutRef = useRef(null)
  const embedContainerRef = useRef(null)

  const text = post?.text || ''
  const images = post?.images || []
  // The stored index can point past the end after a removal; clamp it here rather than in an effect.
  const imageIndex = images.length > 0 ? Math.min(currentImageIndex, images.length - 1) : currentImageIndex
  const embeddedTweet = post?.embeddedTweet || null
  const charCount = xLength(text)
  const isOverLimit = charCount > MAX_CHARS
  const copy = usePostCopy(post, imageIndex)


  const detectRTL = (text) => {
    const rtlRegex = /[\u0591-\u07FF\u200F\u202B\u202E\uFB1D-\uFDFD\uFE70-\uFEFC]/
    return rtlRegex.test(text)
  }

  const isRTL = detectRTL(text)

  const handleTextChange = (e) => {
    if (readOnly || viewAs) return
    const newText = e.target.value
    onChange({ ...post, text: newText })

    autoResizeTextarea()

    if (urlDetectionTimeoutRef.current) {
      clearTimeout(urlDetectionTimeoutRef.current)
    }
    urlDetectionTimeoutRef.current = setTimeout(() => {
      detectAndConvertImageUrls(newText)
    }, 500)
  }

  const autoResizeTextarea = () => {
    const textarea = textareaRef.current
    if (textarea) {
      textarea.style.height = 'auto'
      textarea.style.height = Math.max(textarea.scrollHeight, 120) + 'px'
    }
  }

  useEffect(() => {
    autoResizeTextarea()
  }, [text])

  const detectAndConvertImageUrls = async (text) => {
    if (readOnly || !imageUploadRef.current) return

    const matches = [...text.matchAll(IMAGE_URL_REGEX)]
    if (matches.length === 0) return

    const imageUrls = matches.map(match => match[0])
    const remainingSlots = 4 - images.length
    if (remainingSlots <= 0) return

    const urlsToConvert = imageUrls.slice(0, remainingSlots)
    if (urlsToConvert.length === 0) return

    setDetectingUrls(true)

    try {
      const convertedUrls = []
      for (const url of urlsToConvert) {
        const result = await imageUploadRef.current.addImageFromUrl(url)
        if (result) {
          convertedUrls.push(url)
        }
      }

      if (convertedUrls.length > 0) {
        let updatedText = text
        for (const url of convertedUrls) {
          updatedText = updatedText.replace(url, '').replace(/\s+/g, ' ').trim()
        }
        onChange({ ...post, text: updatedText })
      }
    } catch (error) {
      console.error('Error during URL detection:', error)
    } finally {
      setDetectingUrls(false)
    }
  }

  const handlePaste = async (e) => {
    if (readOnly || !imageUploadRef.current) return

    const items = e.clipboardData?.items
    if (!items) return

    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault()
        const file = item.getAsFile()
        if (file) {
          await imageUploadRef.current.addFiles([file])
        }
      }
    }
  }

  useEffect(() => {
    return () => {
      if (urlDetectionTimeoutRef.current) {
        clearTimeout(urlDetectionTimeoutRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!embeddedTweet || embedVisible) return
    const node = embedContainerRef.current
    if (!node) return

    // Without IntersectionObserver the embed is shown during render (see embedShown), so nothing to observe.
    if (typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setEmbedVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [embeddedTweet, embedVisible])

  const handleEmojiSelect = (emoji) => {
    if (readOnly) return
    const textarea = textareaRef.current
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const newText = text.substring(0, start) + emoji.native + text.substring(end)

    onChange({ ...post, text: newText })

    setTimeout(() => {
      textarea.selectionStart = textarea.selectionEnd = start + emoji.native.length
      textarea.focus()
    }, 0)

    setShowEmojiPicker(false)
  }

  const handleImagesChange = (newImages) => {
    if (readOnly) return
    onChange({ ...post, images: newImages })
  }

  const handleEmbedTweetChange = (url) => {
    if (readOnly) return
    onChange({ ...post, embeddedTweet: url })
  }

  const handleRemoveEmbed = () => {
    if (readOnly) return
    onChange({ ...post, embeddedTweet: null })
    setShowEmbedInput(false)
  }

  const nextImage = () => {
    setCurrentImageIndex((imageIndex + 1) % images.length)
  }

  const prevImage = () => {
    setCurrentImageIndex((imageIndex - 1 + images.length) % images.length)
  }

  const removeCurrentImage = () => {
    const newImages = images.filter((_, i) => i !== imageIndex)
    handleImagesChange(newImages)
    if (imageIndex >= newImages.length && newImages.length > 0) {
      setCurrentImageIndex(newImages.length - 1)
    } else if (newImages.length === 0) {
      setCurrentImageIndex(0)
    }
  }

  return (
    <div className="post-box">
      <div className="post-header">
        {dragHandleProps && (
          <div className="post-drag">
            <IconButton icon="drag" label={`Drag to reorder post ${index + 1}`} handleProps={dragHandleProps} />
          </div>
        )}
        <bdi className="post-number">{index + 1}/{totalPosts}</bdi>
        <div className="post-header-actions">
          <PostCopyMenu post={post} index={index} />
          <RemovePostButton
            readOnly={readOnly}
            reason={reason}
            onRemove={onRemove}
            totalPosts={totalPosts}
            index={index}
          />
        </div>
      </div>

      <div className="post-content">
        <textarea
          ref={textareaRef}
          value={text}
          onChange={handleTextChange}
          onPaste={handlePaste}
          aria-label={`Post ${index + 1} text`}
          placeholder={index === 0 ? "Start your thread..." : "Continue your thread..."}
          className={`post-textarea ${isOverLimit ? 'over-limit' : ''} ${isRTL ? 'rtl' : ''}`}
          dir={isRTL ? 'rtl' : 'ltr'}
          rows={6}
          readOnly={locked}
        />

        <div className="post-toolbar">
          <ToolbarActions
            readOnly={readOnly}
            reason={reason}
            sealedImages={sealedImages}
            showEmojiPicker={showEmojiPicker}
            setShowEmojiPicker={setShowEmojiPicker}
            onEmojiSelect={handleEmojiSelect}
            imageUploadRef={imageUploadRef}
            imageCount={images.length}
            showEmbedInput={showEmbedInput}
            setShowEmbedInput={setShowEmbedInput}
            embedActive={Boolean(showEmbedInput || embeddedTweet)}
          />

          <CharCounter count={charCount} max={MAX_CHARS} over={isOverLimit} />
        </div>

        <LongPostNotice postId={post.id} over={isOverLimit} locked={locked} onShorten={() => textareaRef.current?.focus()} />

        <UrlDetectionStatus show={detectingUrls} />

        <EmbedInput
          readOnly={readOnly}
          show={showEmbedInput}
          value={embeddedTweet || ''}
          onChange={handleEmbedTweetChange}
        />

        {embeddedTweet && (
          <EmbedArea
            embeddedTweet={embeddedTweet}
            embedShown={embedShown}
            containerRef={embedContainerRef}
            readOnly={locked}
            onRemove={handleRemoveEmbed}
          />
        )}

        <PostImages
          sealed={sealedImages}
          readOnly={readOnly}
          uploadRef={imageUploadRef}
          images={images}
          onChange={handleImagesChange}
          postId={post.id}
          carousel={{
            imageIndex,
            readOnly: locked,
            copied: copy.image[0],
            onCopy: copy.image[1],
            onRemoveCurrent: removeCurrentImage,
            onPrev: prevImage,
            onNext: nextImage,
            onSelect: setCurrentImageIndex
          }}
        />
      </div>
    </div>
  )
}

// The post's images: the upload area and the carousel. In a locked draft (#398 part 1) the images are sealed files, so only
// their number shows. Split out of PostBox for the lint complexity limit.
function PostImages({ sealed, readOnly, uploadRef, images, onChange, postId, carousel }) {
  if (sealed) {
    if (images.length === 0) return null
    return <p className="embed-status">{images.length === 1 ? 'This post has 1 image.' : `This post has ${images.length} images.`} {LOCKED_IMAGES_REASON}.</p>
  }
  return (
    <>
      {!readOnly && <ImageUpload ref={uploadRef} images={images} onChange={onChange} postId={postId} />}
      {images.length > 0 && <ImageCarousel images={images} {...carousel} />}
    </>
  )
}

// A post is not editable when the page is read-only or the admin is viewing as a user (#291). Outside PostBox for the lint complexity limit.
const isLocked = (readOnly, viewAs) => readOnly || Boolean(viewAs)

// The embedded tweet and its remove button. Split out of PostBox to keep it within the lint complexity limit.
function EmbedArea({ embeddedTweet, embedShown, containerRef, readOnly, onRemove }) {
  return (
    <div className="embedded-tweet-container" ref={containerRef}>
      {embedShown ? (
        <LoadBoundary>
          <Suspense fallback={<div className="embed-status">Loading tweet…</div>}>
            <TweetEmbed url={embeddedTweet} />
          </Suspense>
        </LoadBoundary>
      ) : (
        <div className="embed-status">Tweet will load when visible…</div>
      )}
      <div className="embed-actions">
        {!readOnly && (
          <Button variant="danger-quiet" size="sm" onClick={onRemove}>
            Remove embed
          </Button>
        )}
      </div>
    </div>
  )
}

// The post's toolbar buttons (emoji, image, embed). Not shown read-only. Split out of PostBox for the lint complexity limit.
function ToolbarActions({
  readOnly,
  reason,
  sealedImages,
  showEmojiPicker,
  setShowEmojiPicker,
  onEmojiSelect,
  imageUploadRef,
  imageCount,
  showEmbedInput,
  setShowEmbedInput,
  embedActive
}) {
  if (readOnly) return null
  return (
    <div className="toolbar-actions">
      <IconButton
        icon="emoji"
        label="Add emoji"
        pressed={showEmojiPicker}
        disabledReason={reason}
        onClick={() => setShowEmojiPicker(!showEmojiPicker)}
      />
      {showEmojiPicker && (
        <LoadBoundary>
          <Suspense fallback={<div className="emoji-picker-loading">Loading…</div>}>
            <EmojiPicker
              onSelect={onEmojiSelect}
              onClose={() => setShowEmojiPicker(false)}
            />
          </Suspense>
        </LoadBoundary>
      )}

      <IconButton
        icon="image"
        label="Add image"
        disabled={imageCount >= 4}
        disabledReason={sealedImages ? LOCKED_IMAGES_REASON : reason}
        onClick={() => imageUploadRef.current?.triggerFileSelect()}
      />

      <IconButton
        icon="link"
        label="Embed tweet"
        pressed={embedActive}
        disabledReason={reason}
        onClick={() => setShowEmbedInput(!showEmbedInput)}
      />
    </div>
  )
}

// The tweet URL input shown when the embed button is on. Split out of PostBox for the lint complexity limit.
function EmbedInput({ readOnly, show, value, onChange }) {
  if (readOnly || !show) return null
  return (
    <div className="embed-input">
      <Input
        value={value}
        onChange={onChange}
        placeholder="Paste tweet URL to embed..."
        ariaLabel="Tweet URL"
        autoFocus
      />
    </div>
  )
}

// The Remove button on a post when the thread has more than one post. Split out of PostBox for the lint complexity limit.
function RemovePostButton({ readOnly, reason, onRemove, totalPosts, index }) {
  if (readOnly || !onRemove || totalPosts <= 1) return null
  return <IconButton icon="trash" variant="danger" label={`Remove post ${index + 1}`} disabledReason={reason} onClick={onRemove} />
}

// The character count under the post text. Split out of PostBox for the lint complexity limit.
function CharCounter({ count, max, over }) {
  return (
    <div className={`char-counter ${over ? 'over-limit' : ''}`}>
      <Count value={count} max={max} />
      {over && ` (${count - max} over)`}
    </div>
  )
}

// Shown while pasted or typed image URLs are being converted. Split out of PostBox for the lint complexity limit.
function UrlDetectionStatus({ show }) {
  if (!show) return null
  return (
    <Banner tone="info" role="status">
      Detecting and converting image URLs...
    </Banner>
  )
}
