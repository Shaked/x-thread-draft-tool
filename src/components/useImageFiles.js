import { useCallback, useContext, useSyncExternalStore } from 'react'
import { useParams } from 'react-router-dom'
import { uploadImage, uploadImageFromUrl } from '../utils/images'
import { beginUpload, endUpload } from '../utils/pendingUploads'
import { compressImage } from '../utils/compressImage'
import { MAX_FILE_BYTES, MAX_IMAGES, planOf, setUploads, uploadSession, uploadsOf, watchUploads } from '../utils/imageFiles'
import { LockedDraftContext } from '../utils/lockedDrafts'
import { sealedGifs, uploadSealedImage } from '../utils/lockedImages'
import { imageUrlOf } from '../utils/clipboard'

const ANSWER_FIRST = 'Answer the question above first, then add these files again.'
const NOT_LOGGED_IN = 'You must be logged in to upload images'
const messageOf = (err, fallback) => (err.status === 401 ? NOT_LOGGED_IN : err.message || fallback)

async function prepare(file) {
  let small
  try {
    small = await compressImage(file)
  } catch {
    throw new Error('This image could not be read. Try a PNG or JPEG.')
  }
  if (small.size > MAX_FILE_BYTES) throw new Error('This file is over 4 MB. Choose a smaller one.')
  return small
}

/** Uploads files to one post. A file that fails stays in `failed` until it is tried again or discarded; the others are kept. */
export default function useImageFiles({ images, postId, onAdd, onReplace, off }) {
  const { id: draftId } = useParams()
  const lockedDraftId = useContext(LockedDraftContext)
  const key = `${draftId}|${postId}`
  const state = useSyncExternalStore(watchUploads, useCallback(() => uploadsOf(key), [key]))
  const set = (update) => setUploads(key, update)
  const running = () => uploadsOf(key).sending + (uploadsOf(key).fetching ? 1 : 0)

  const upload = async (file) => {
    const small = await prepare(file)
    return lockedDraftId ? uploadSealedImage(small, lockedDraftId, postId) : uploadImage(small, draftId || 'temp')
  }

  const send = async (files, { replace = null, method = 'file', retry = null } = {}) => {
    const opened = uploadSession()
    set((now) => ({ ask: null, sending: now.sending + files.length, failed: now.failed.filter((one) => one.id !== retry) }))
    beginUpload()
    const results = await Promise.allSettled(files.map(upload))
    const added = results.filter((one) => one.status === 'fulfilled').map(({ value }) => ({ url: value, uploadMethod: method }))
    const failed = results.flatMap(({ reason }, index) =>
      reason ? [{ id: crypto.randomUUID(), file: files[index], replace, method, message: messageOf(reason, 'The upload failed.') }] : [])
    if (added.length > 0) {
      if (replace) onReplace(replace, added[0])
      else onAdd(added)
    }
    endUpload()
    if (opened !== uploadSession()) return
    set((now) => ({ sending: now.sending - files.length, failed: [...now.failed, ...failed] }))
  }

  // Opening sealed files takes a moment on a phone, so it counts as an upload.
  const gifsOfLocked = async () => {
    const opened = uploadSession()
    beginUpload()
    set((now) => ({ checking: now.checking + 1 }))
    const gifs = await sealedGifs(lockedDraftId, postId, images.map(imageUrlOf))
    endUpload()
    if (opened === uploadSession()) set((now) => ({ checking: now.checking - 1 }))
    return gifs
  }

  const start = async (files, options = {}) => {
    if (off) return
    if (uploadsOf(key).ask) return set(() => ({ error: ANSWER_FIRST }))
    const pictures = Array.from(files).filter((file) => file.type.startsWith('image/'))
    set(() => ({ error: pictures.length < files.length ? 'Only image files are allowed' : null }))
    if (pictures.length === 0) return
    const opened = uploadSession()
    const gifs = lockedDraftId ? await gifsOfLocked() : []
    if (opened !== uploadSession()) return
    if (options.retry && !uploadsOf(key).failed.some((one) => one.id === options.retry)) return
    const { kept, notes } = planOf(images, pictures, { ...options, gifs, sending: running() })
    if (notes.length > 0) return set(() => ({ ask: { files: kept, notes, options, all: kept.length === pictures.length } }))
    return send(kept, options)
  }

  // Another image may have arrived while the question was open.
  const confirm = () => {
    const { files, options } = state.ask
    const { kept, notes } = planOf(images, files, { ...options, sending: running() })
    set((now) => ({ error: now.error === ANSWER_FIRST ? null : now.error }))
    if (kept.length < files.length) return set(() => ({ ask: { files: kept, notes, options, all: false } }))
    return send(files, options)
  }

  const discard = (row) => set((now) => ({ failed: now.failed.filter((one) => one.id !== row.id) }))

  const addFromUrl = async (imageUrl) => {
    if (off) return
    if (images.length + running() >= MAX_IMAGES) {
      set(() => ({ error: 'Maximum 4 images reached' }))
      return null
    }
    const opened = uploadSession()
    set(() => ({ error: null, fetching: true }))
    beginUpload()
    try {
      const image = await uploadImageFromUrl(imageUrl, draftId || 'temp')
      onAdd([image])
      return image
    } catch (err) {
      const error = `${messageOf(err, 'Failed to fetch image from URL')} - URL: ${imageUrl.substring(0, 50)}...`
      if (opened !== uploadSession()) return null
      set(() => ({ error }))
      setTimeout(() => opened === uploadSession() && set((now) => (now.error === error ? { error: null } : {})), 5000)
      return null
    } finally {
      endUpload()
      if (opened === uploadSession()) set(() => ({ fetching: false }))
    }
  }

  return {
    ...state,
    busy: state.checking > 0 || state.sending > 0 || state.fetching,
    start,
    confirm,
    cancel: () => set(() => ({ ask: null, error: null })),
    // The row stays until the file is really sent: a question about the limit may still be cancelled.
    retry: (row) => start([row.file], { replace: row.replace, method: row.method, retry: row.id }),
    discard,
    addFromUrl
  }
}
