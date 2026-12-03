// #398: the carousel of a locked draft. An error while opening a sealed file (its text included) never reaches the markup:
// the carousel shows a fixed sentence as text, and no <img> is made from it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import ImageCarousel from '../../src/components/ImageCarousel.jsx'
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
})
