// #1169: a file that failed stays until it is really sent, and a GIF in a locked draft is known although its address does not say so.
import { createRef } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ImageUpload from '../../src/components/ImageUpload.jsx'
import { LockedDraftContext } from '../../src/utils/lockedDrafts'
import { sealedGifs, uploadSealedImage } from '../../src/utils/lockedImages'
import { forgetUploads } from '../../src/utils/imageFiles'
import { uploadsPending } from '../../src/utils/pendingUploads'
import { uploadImage, uploadImageFromUrl } from '../../src/utils/images'

vi.mock('../../src/utils/images', async (original) => ({ ...(await original()), uploadImage: vi.fn(), uploadImageFromUrl: vi.fn() }))
vi.mock('../../src/utils/lockedImages', async (original) => ({ ...(await original()), sealedGifs: vi.fn(), uploadSealedImage: vi.fn() }))
vi.mock('../../src/utils/compressImage', () => ({ compressImage: async (file) => file }))

const png = new File(['x'], 'one.png', { type: 'image/png' })
const upload = createRef()
const onAdd = vi.fn()
let postId = 0
const view = (images, locked = null) => (
  <LockedDraftContext.Provider value={locked}>
    <MemoryRouter initialEntries={['/draft/d1']}>
      <Routes><Route path="/draft/:id" element={<ImageUpload ref={upload} images={images} postId={`p${postId}`} onAdd={onAdd} onReplace={vi.fn()} />} /></Routes>
    </MemoryRouter>
  </LockedDraftContext.Provider>
)
const click = (name) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => { postId += 1 })
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('keeps a failed file when its retry does not fit, and sends it once there is room', async () => {
  uploadImage.mockRejectedValueOnce(new Error('No connection')).mockResolvedValueOnce('/f/one.png')
  const { rerender } = render(view(['a']))
  act(() => { upload.current.addFiles([png]) })
  await screen.findByText(/No connection/)

  rerender(view(['a', 'b', 'c', 'd']))
  click('Retry one.png')
  await screen.findByText(/already has 4 images/)
  click('Close')
  expect(screen.getByRole('button', { name: 'Retry one.png' })).toBeTruthy()

  rerender(view(['a']))
  click('Retry one.png')
  await waitFor(() => expect(onAdd).toHaveBeenCalledWith([{ url: '/f/one.png', uploadMethod: 'clipboard' }]))
  expect(screen.queryByRole('button', { name: 'Retry one.png' })).toBeNull()
  expect(uploadImage).toHaveBeenCalledTimes(2)
})

it('asks before an image joins a sealed GIF', async () => {
  sealedGifs.mockResolvedValue(['/f/1.sealed'])
  render(view(['/f/1.sealed'], 'd1'))
  act(() => { upload.current.addFiles([png]) })
  await screen.findByText(/only when it is alone/)
  expect(uploadSealedImage).not.toHaveBeenCalled()
})

it('keeps the first choice when more files come before its question is answered', async () => {
  uploadImage.mockResolvedValue('/f/ok.png')
  render(view(['a', 'b', 'c']))
  act(() => { upload.current.addFiles([png, new File(['x'], 'two.png', { type: 'image/png' })]) })
  await screen.findByText(/room for 1 more/)
  act(() => { upload.current.addFiles([new File(['x'], 'three.png', { type: 'image/png' })]) })
  await screen.findByText(/Answer the question above first/)
  click('Add the first one')
  await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1))
  expect(uploadImage.mock.calls.map(([file]) => file.name)).toEqual(['one.png'])
  expect(screen.queryByText(/Answer the question/)).toBeNull()
})

it('counts an image that is still fetched from a link', async () => {
  let arrive
  uploadImageFromUrl.mockReturnValue(new Promise((resolve) => { arrive = resolve }))
  render(view(['a', 'b', 'c']))
  act(() => { upload.current.addImageFromUrl('https://x.test/i.png') })
  act(() => { upload.current.addFiles([png]) })
  await screen.findByText(/already has 4 images/)
  await act(async () => arrive({ url: '/f/i.png' }))
  expect(uploadImage).not.toHaveBeenCalled()
})

it('forgets messages and files when the editor closes, also of an upload that ends later', async () => {
  let fail
  uploadImage.mockReturnValue(new Promise((_, reject) => { fail = reject }))
  const { unmount } = render(view(['a']))
  act(() => { upload.current.addFiles([png]) })
  await screen.findByText('Uploading…')
  unmount()
  forgetUploads()
  await act(async () => fail(new Error('No connection')))
  render(view(['a']))
  expect(screen.queryByText('Uploading…')).toBeNull()
  expect(screen.queryByText(/No connection/)).toBeNull()
})

it('says so when one of the files is not an image, and adds the others', async () => {
  uploadImage.mockResolvedValue('/f/ok.png')
  render(view(['a']))
  act(() => { upload.current.addFiles([png, new File(['x'], 'IMG_1.HEIC')]) })
  await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1))
  expect(screen.getByText('Only image files are allowed')).toBeTruthy()
})

it('asks again when another image took the last place before the answer', async () => {
  const { rerender } = render(view(['a', 'b', 'c']))
  act(() => { upload.current.addFiles([png, new File(['x'], 'two.png', { type: 'image/png' })]) })
  await screen.findByText(/room for 1 more/)
  rerender(view(['a', 'b', 'c', 'd']))
  click('Add the first one')
  await screen.findByText(/already has 4 images/)
  expect(uploadImage).not.toHaveBeenCalled()
})

it('is busy while it opens the images of a locked draft', async () => {
  let open
  sealedGifs.mockReturnValue(new Promise((resolve) => { open = resolve }))
  uploadSealedImage.mockResolvedValue('/f/2.sealed')
  render(view(['/f/1.sealed'], 'd1'))
  act(() => { upload.current.addFiles([png]) })
  expect(screen.getByText('Uploading…')).toBeTruthy()
  expect(uploadsPending()).toBe(true)
  await act(async () => open([]))
  await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1))
  expect(uploadsPending()).toBe(false)
})
