// #398: the carousel of a locked draft. An error while opening a sealed file (its text included) never reaches the markup:
// the carousel shows a fixed sentence as text, and no <img> is made from it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import ImageCarousel, { fitSize } from '../../src/components/ImageCarousel.jsx'
import { setUnlocked, lock } from '../../src/utils/privateKeySession'
import { forgetOpenedImages, sealImage } from '../../src/utils/lockedImages'

const EVIL = '<img src=x onerror="window.__pwned=1">'
const URL_ = 'https://store.private.blob.vercel-storage.com/drafts/11111111-2222-4333-8444-555555555555/aaaaaaaa-2222-4333-8444-bbbbbbbbbbbb/cccccccc-2222-4333-8444-dddddddddddd-x.sealed'

afterEach(() => {
  cleanup()
  lock()
  forgetOpenedImages()
  vi.unstubAllGlobals()
  delete window.__pwned
})

describe('ImageCarousel, locked draft', () => {
  it('an error whose text holds HTML shows the fixed sentence as text, and no image', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
    setUnlocked({ privateKey: pair.privateKey, publicJwk: {} })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error(EVIL) }))
    const { container } = render(
      <ImageCarousel images={[{ url: URL_ }]} imageIndex={0} sealed="aaaaaaaa-2222-4333-8444-bbbbbbbbbbbb" postId="p1" onCopy={() => {}} onRemoveCurrent={() => {}} onPrev={() => {}} onNext={() => {}} onSelect={() => {}} />
    )
    expect(await screen.findByText('This image does not open with your key.')).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
    expect(container.innerHTML).not.toContain('onerror')
    expect(window.__pwned).toBeUndefined()
  })

  it('a file that opens to bytes that are not an image (HTML) is not shown', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
    setUnlocked({ privateKey: pair.privateKey, publicJwk: {} })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new TextEncoder().encode(EVIL))))
    const { container } = render(
      <ImageCarousel images={[{ url: URL_ }]} imageIndex={0} sealed="aaaaaaaa-2222-4333-8444-bbbbbbbbbbbb" postId="p1" onCopy={() => {}} onRemoveCurrent={() => {}} onPrev={() => {}} onNext={() => {}} onSelect={() => {}} />
    )
    expect(await screen.findByText('This image does not open with your key.')).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
    expect(container.innerHTML).not.toContain('onerror')
  })

  it('opening a locked image writes nothing to localStorage or sessionStorage', async () => {
    localStorage.clear()
    sessionStorage.clear()
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
    setUnlocked({ privateKey: pair.privateKey, publicJwk: { kty: 'EC', crv: 'P-256', x, y } })
    const DRAFT = 'aaaaaaaa-2222-4333-8444-bbbbbbbbbbbb'
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
    const { fileId, sealed } = await sealImage({ kty: 'EC', crv: 'P-256', x, y }, DRAFT, 'p1', png)
    const url = URL_.replace('cccccccc-2222-4333-8444-dddddddddddd', fileId)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sealed)))
    render(
      <ImageCarousel images={[{ url }]} imageIndex={0} sealed={DRAFT} postId="p1" onCopy={() => {}} onRemoveCurrent={() => {}} onPrev={() => {}} onNext={() => {}} onSelect={() => {}} />
    )
    expect(await screen.findByRole('img', { name: 'Preview 1' })).toBeTruthy()
    expect(setItem).not.toHaveBeenCalled()
    expect(localStorage.length + sessionStorage.length).toBe(0)
    setItem.mockRestore()
  })

  // A real sealed PNG, opened by the carousel; createImageBitmap is stubbed to a bitmap of the given size (or a rejection).
  async function renderOpened(decode) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
    const pub = { kty: 'EC', crv: 'P-256', x, y }
    setUnlocked({ privateKey: pair.privateKey, publicJwk: pub })
    const DRAFT = 'aaaaaaaa-2222-4333-8444-bbbbbbbbbbbb'
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
    const { fileId, sealed } = await sealImage(pub, DRAFT, 'p1', png)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sealed)))
    vi.stubGlobal('createImageBitmap', vi.fn(decode))
    return render(
      <ImageCarousel images={[{ url: URL_.replace('cccccccc-2222-4333-8444-dddddddddddd', fileId) }]} imageIndex={0} sealed={DRAFT} postId="p1" onCopy={() => {}} onRemoveCurrent={() => {}} onPrev={() => {}} onNext={() => {}} onSelect={() => {}} />
    )
  }

  it('draws a large picture at most 2048 px on its longer side, a small one at its size, and closes the bitmap', async () => {
    const close = vi.fn()
    const view = await renderOpened(async () => ({ width: 6000, height: 4000, close }))
    const canvas = await screen.findByRole('img', { name: 'Preview 1' })
    await waitFor(() => expect([canvas.width, canvas.height]).toEqual([2048, 1365]))
    expect(close).toHaveBeenCalled()
    view.unmount()
    expect([canvas.width, canvas.height]).toEqual([0, 0])
    expect(fitSize(640, 480)).toEqual({ width: 640, height: 480 })
    expect(fitSize(1000, 5000)).toEqual({ width: 410, height: 2048 })
  })

  it('a picture that does not decode shows the fixed sentence, as text', async () => {
    await renderOpened(async () => { throw new Error('<img src=x onerror=alert(1)>') })
    expect(await screen.findByText('This image does not open with your key.')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
    expect(document.body.innerHTML).not.toContain('onerror')
  })
})
