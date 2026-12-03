// #398: the carousel of a locked draft. An error while opening a sealed file (its text included) never reaches the markup:
// the carousel shows a fixed sentence as text, and no <img> is made from it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import ImageCarousel from '../../src/components/ImageCarousel.jsx'
import { setUnlocked, lock } from '../../src/utils/privateKeySession'
import { forgetOpenedImages } from '../../src/utils/lockedImages'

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
})
