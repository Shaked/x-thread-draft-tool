// #398 part 2: the image files of a locked draft. The browser seals each file with a fresh key, bound to its draft, its post
// and its file id; a file moved to another post or draft does not open. A file the server sealed (an image from a link) is
// bound to its draft only and opens in any post of it. Fake data only.
import { describe, expect, it, vi } from 'vitest'
import { downloadImage, fileIdOf, forgetOpenedImages, imageTypeOf, openImage, sealImage } from '../../src/utils/lockedImages.js'
import { imageInfo, sealBytes } from '../../src/utils/sealedBox.js'

const DRAFT = 'aaaaaaaa-2222-4333-8444-bbbbbbbbbbbb'
const OTHER_DRAFT = 'cccccccc-2222-4333-8444-dddddddddddd'
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8])

async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  return { privateKey: pair.privateKey, publicJwk: { kty: 'EC', crv: 'P-256', x, y } }
}
const urlFor = (draftId, fileId) => `https://store.private.blob.vercel-storage.com/drafts/11111111-2222-4333-8444-555555555555/${draftId}/${fileId}-AbC123.sealed`
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer())

describe('locked draft images', () => {
  it('seals each file with its own key: the same bytes seal to different files, none holds the plain bytes', async () => {
    const key = await keyPair()
    const a = await sealImage(key.publicJwk, DRAFT, 'p1', PNG)
    const b = await sealImage(key.publicJwk, DRAFT, 'p1', PNG)
    expect(a.fileId).not.toBe(b.fileId)
    expect(a.sealed[0]).toBe(0x04) // the raw ephemeral key starts the file, so no image type matches it
    expect(Buffer.from(a.sealed.slice(0, 65)).equals(Buffer.from(b.sealed.slice(0, 65)))).toBe(false)
    expect(Buffer.from(a.sealed).includes(Buffer.from(PNG.slice(0, 8)))).toBe(false)
    expect(imageTypeOf(a.sealed)).toBeNull()
  })

  it('opens in its own post as an image Blob with the type from its bytes', async () => {
    const key = await keyPair()
    const { fileId, sealed } = await sealImage(key.publicJwk, DRAFT, 'p1', PNG)
    const blob = await openImage(key.privateKey, DRAFT, 'p1', urlFor(DRAFT, fileId), sealed)
    expect(blob.type).toBe('image/png')
    expect(await bytesOf(blob)).toEqual(PNG)
  })

  it('a file moved to another post, another draft or another file name does not open', async () => {
    const key = await keyPair()
    const { fileId, sealed } = await sealImage(key.publicJwk, DRAFT, 'p1', PNG)
    await expect(openImage(key.privateKey, DRAFT, 'p2', urlFor(DRAFT, fileId), sealed)).rejects.toThrow()
    await expect(openImage(key.privateKey, OTHER_DRAFT, 'p1', urlFor(OTHER_DRAFT, fileId), sealed)).rejects.toThrow()
    await expect(openImage(key.privateKey, DRAFT, 'p1', urlFor(DRAFT, crypto.randomUUID()), sealed)).rejects.toThrow()
  })

  it('does not open with another key, or when a byte changed', async () => {
    const key = await keyPair()
    const other = await keyPair()
    const { fileId, sealed } = await sealImage(key.publicJwk, DRAFT, 'p1', PNG)
    await expect(openImage(other.privateKey, DRAFT, 'p1', urlFor(DRAFT, fileId), sealed)).rejects.toThrow()
    const changed = sealed.slice()
    changed[changed.length - 1] ^= 1
    await expect(openImage(key.privateKey, DRAFT, 'p1', urlFor(DRAFT, fileId), changed)).rejects.toThrow()
  })

  it('a file the server sealed (an image from a link) opens in any post of its draft, not in another draft', async () => {
    const key = await keyPair()
    const fileId = crypto.randomUUID()
    const sealed = await sealBytes(key.publicJwk, imageInfo(DRAFT, fileId), PNG)
    expect((await openImage(key.privateKey, DRAFT, 'any-post', urlFor(DRAFT, fileId), sealed)).type).toBe('image/png')
    await expect(openImage(key.privateKey, OTHER_DRAFT, 'any-post', urlFor(OTHER_DRAFT, fileId), sealed)).rejects.toThrow()
  })

  it('a sealed file that opens to something other than an image is refused', async () => {
    const key = await keyPair()
    const { fileId, sealed } = await sealImage(key.publicJwk, DRAFT, 'p1', new TextEncoder().encode('<svg onload=alert(1)>'))
    await expect(openImage(key.privateKey, DRAFT, 'p1', urlFor(DRAFT, fileId), sealed)).rejects.toThrow('not an image')
  })

  it('reads the image type and the file id', () => {
    expect(imageTypeOf(PNG)).toBe('image/png')
    expect(imageTypeOf(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(imageTypeOf(new TextEncoder().encode('GIF89a'))).toBe('image/gif')
    expect(imageTypeOf(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp')
    expect(imageTypeOf(new TextEncoder().encode('RIFF\0\0\0\0WAVE'))).toBeNull()
    const fileId = crypto.randomUUID()
    expect(fileIdOf(urlFor(DRAFT, fileId))).toBe(fileId)
    expect(fileIdOf('https://example.com/a.png')).toBeNull()
  })

  it('Download image keeps its address alive after the click and frees it after a delay, or when the editor closes', () => {
    vi.useFakeTimers()
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:test-1')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      downloadImage(new Blob([PNG], { type: 'image/png' }), 'image-1')
      expect(click).toHaveBeenCalledTimes(1)
      expect(revoke).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1000)
      expect(revoke).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1000)
      expect(revoke).toHaveBeenCalledWith('blob:test-1')
      create.mockImplementation(() => 'blob:test-2')
      downloadImage(new Blob([PNG], { type: 'image/png' }), 'image-2')
      forgetOpenedImages()
      expect(revoke).toHaveBeenCalledWith('blob:test-2')
      vi.advanceTimersByTime(2000)
      expect(revoke).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })
})
