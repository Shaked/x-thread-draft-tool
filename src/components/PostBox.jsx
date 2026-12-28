import { useState, useRef, useEffect, useContext, lazy, Suspense } from 'react'
import ImageUpload from './ImageUpload'
import ImageCarousel from './ImageCarousel'
import Banner from '../ui/Banner'
import Button from '../ui/Button'
import Count from '../ui/Count'
import IconButton from '../ui/IconButton'
import { useViewAs, viewAsReason } from '../utils/viewAs'
import Input from '../ui/Input'
import Field from '../ui/Field'
import { isTweetUrl } from '../../server/tweet-url.js'
import LoadBoundary from '../ui/LoadBoundary'
import { xLength } from '../utils/xLength.js'
import { detectRTL } from '../utils/textDir.js'
import { copyImage, imageUrlOf } from '../utils/clipboard.js'
import { useCopied } from '../utils/useCopied.js'
import PostCopyMenu from './PostCopyMenu'
import LongPostNotice from './LongPostNotice'
import PostMarks from './PostMarks'
import { LockedDraftContext } from '../utils/lockedDrafts.js'
import { useMarksContext } from '../utils/marksContext.js'
import { useToast } from '../ui/Toast'
import './PostBox.css'

const EmojiPicker = lazy(() => import('./EmojiPicker'))
const TweetEmbed = lazy(() => import('./TweetEmbed'))

const MAX_CHARS = 280
const IMAGE_URL_REGEX = /https?:\/\/[^\s]+?\.(jpg|jpeg|png|gif|webp|bmp|svg)(\?[^\s]*)?/gi

export default function PostBox({ post, index, totalPosts, onChange, onRemove, readOnly = false, dragHandleProps }) {
  const viewAs = useViewAs()
  const reason = viewAsReason(viewAs)
  const locked = isLocked(readOnly, viewAs)
  // A locked draft (#398): its draft id. Its images are sealed files, opened in this browser to be shown.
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
  const [copiedImage, copyShown] = useCopied()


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
            showEmojiPicker={showEmojiPicker}
            setShowEmojiPicker={setShowEmojiPicker}
            onEmojiSelect={handleEmojiSelect}
            imageUploadRef={imageUploadRef}
            imageCount={images.length}
            showEmbedInput={showEmbedInput}
            setShowEmbedInput={setShowEmbedInput}
            embedActive={Boolean(showEmbedInput || embeddedTweet)}
            markText={<MarkTextButton post={post} index={index} textareaRef={textareaRef} />}
          />

          <CharCounter count={charCount} max={MAX_CHARS} over={isOverLimit} />
        </div>

        <LongPostNotice postId={post.id} over={isOverLimit} locked={locked} onShorten={() => textareaRef.current?.focus()} />

        <PostMarks postId={post.id} />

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
            copied: copiedImage === imageIndex,
            onCopy: () => copyShown(imageIndex, () => copyImage(imageUrlOf(images[imageIndex]))),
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

// The post's images: the upload area and the carousel. In a locked draft (#398) `sealed` is its id: the files are sealed in
// this browser before upload and opened here to be shown. Split out of PostBox for the lint complexity limit.
function PostImages({ sealed, readOnly, uploadRef, images, onChange, postId, carousel }) {
  return (
    <>
      {!readOnly && <ImageUpload ref={uploadRef} images={images} onChange={onChange} postId={postId} />}
      {images.length > 0 && <ImageCarousel images={images} sealed={sealed} postId={postId} {...carousel} />}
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
          <Button variant="danger-quiet" size="sm" icon="trash" onClick={onRemove}>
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
  showEmojiPicker,
  setShowEmojiPicker,
  onEmojiSelect,
  imageUploadRef,
  imageCount,
  showEmbedInput,
  setShowEmbedInput,
  embedActive,
  markText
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
        disabledReason={reason}
        onClick={() => imageUploadRef.current?.triggerFileSelect()}
      />

      <IconButton
        icon="link"
        label="Embed tweet"
        pressed={embedActive}
        disabledReason={reason}
        onClick={() => setShowEmbedInput(!showEmbedInput)}
      />

      {markText}
    </div>
  )
}

// The selected range without the white space at its ends, with its quote from the post text; null when nothing is left (3.4).
function trimmedSelection(text, range) {
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)) return null
  let start = Math.max(0, Math.min(range.start, range.end))
  let end = Math.min(text.length, Math.max(range.start, range.end))
  while (start < end && /\s/u.test(text[start])) start += 1
  while (end > start && /\s/u.test(text[end - 1])) end -= 1
  return end > start ? { start, end, quote: text.slice(start, end) } : null
}

// A mark is at most this long (the column check of 026_draft_marks.sql and the route limit), as in src/utils/markTap.js.
const MAX_MARK = 1000

// "Mark text" (docs/plans/draft-marks.md 3.4): marks the text selected in this post with a note. Shown only while mark features are available,
// and always enabled then: the selection is not tracked into state (selection events differ between iOS Safari and Android Chrome). The
// selection is read when the press starts (`pointerdown`, or the key that presses it), before the tap can blur the textarea or collapse the
// selection, and the click uses that stored range once. Only a click with no press before it (assistive technology that clicks directly, such
// as a screen reader's browse mode) reads the selection at click time. Preventing `mousedown` keeps the focus and the visible selection in the
// textarea where the browser allows it; nothing depends on that. The dialog opens in the same tap (a phone shows the keyboard only for a focus
// made during the tap) with the note focused; Save waits for the editor's pending save, then creates the mark (`createNow`).
function MarkTextButton({ post, index, textareaRef }) {
  const store = useMarksContext()
  const toast = useToast()
  const range = useRef(null)
  if (!store.enabled) return null
  const read = () => {
    const textarea = textareaRef.current
    return textarea ? { start: textarea.selectionStart, end: textarea.selectionEnd } : null
  }
  const remember = () => {
    range.current = read()
  }
  const mark = () => {
    const picked = trimmedSelection(post.text ?? '', range.current ?? read())
    range.current = null
    if (!picked) return toast({ message: 'Select text in the post first.' })
    if (picked.end - picked.start > MAX_MARK) return toast({ message: 'Select at most 1000 characters.' })
    store.openNew({ post_id: post.id, ...picked, kind: 'note', note: '' })
  }
  return (
    <span onPointerDownCapture={remember} onKeyDownCapture={remember} onMouseDown={(event) => event.preventDefault()}>
      <Button size="sm" haspopup="dialog" ariaLabel={`Mark text in post ${index + 1}`} onClick={mark}>
        Mark text
      </Button>
    </span>
  )
}

function EmbedInput({ readOnly, show, value, onChange }) {
  if (readOnly || !show) return null
  return <EmbedField value={typeof value === 'string' ? value : ''} onChange={onChange} />
}

function EmbedField({ value, onChange }) {
  const [pending, setPending] = useState(null)
  const edit = (raw) => {
    const url = raw.trim()
    if (url && !isTweetUrl(url)) {
      setPending(raw)
      return
    }
    setPending(null)
    onChange(url || null)
  }
  return (
    <div className="embed-input">
      <Field label="Tweet URL" error={pending === null ? null : 'Use https://x.com/name/status/123 or the same path on twitter.com.'}>
        <Input value={pending ?? value} onChange={edit} placeholder="https://x.com/name/status/123" autoFocus />
      </Field>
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
