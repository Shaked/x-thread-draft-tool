import { describe, expect, it, vi, afterEach } from 'vitest'
import { copyImage, copyPost, copyPostText, copyText } from '../../src/utils/clipboard.js'

afterEach(() => vi.unstubAllGlobals())

const blobText = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob) })

// What copyPost wrote, as { plain, html }.
async function written(post) {
  const write = vi.fn().mockResolvedValue()
  vi.stubGlobal('navigator', { clipboard: { write } })
  vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
  await copyPost(post)
  const data = write.mock.calls[0][0][0].data
  return { types: Object.keys(data).sort(), plain: await blobText(data['text/plain']), html: await blobText(data['text/html']) }
}

describe('copyPost content', () => {
  const post = { text: 'Hi <b> & "you"\nline2', embeddedTweet: 'https://x.com/a/status/1', images: ['/img/a.png', { url: 'https://h.test/b.jpg' }] }

  it('plain is the text then the link; html has escaped text, the link and every image as an absolute address', async () => {
    const { types, plain, html } = await written(post)
    expect(types).toEqual(['text/html', 'text/plain'])
    expect(plain).toBe('Hi <b> & "you"\nline2\n\nhttps://x.com/a/status/1')
    expect(html).toContain('Hi &lt;b&gt; &amp; &quot;you&quot;<br>line2')
    expect(html).toContain('<p dir="auto">Hi &lt;b&gt;')
    expect(html).toContain('<p dir="auto"><a href="https://x.com/a/status/1">')
    expect(html).toContain('<a href="https://x.com/a/status/1">')
    expect(html).toContain(`<img src="${window.location.origin}/img/a.png">`)
    expect(html).toContain('<img src="https://h.test/b.jpg">')
  })

  it('leaves out what the post does not have', async () => {
    expect(await written({ text: 'only' })).toMatchObject({ plain: 'only', html: '<p dir="auto">only</p>' })
  })
})

describe('writes', () => {
  it('copyText writes the text', async () => {
    const writeText = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await copyText('x')
    expect(writeText).toHaveBeenCalledWith('x')
  })

  it('copyPost rejects when the clipboard refuses, so the caller can show a toast', async () => {
    vi.stubGlobal('navigator', { clipboard: { write: vi.fn().mockRejectedValue(new Error('denied')) } })
    vi.stubGlobal('ClipboardItem', class { constructor() {} })
    await expect(copyPost({ text: 'a' })).rejects.toThrow('denied')
  })
})

describe('copyPostText', () => {
  it('writes only the text, not the link or the images', async () => {
    const writeText = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await copyPostText({ text: 'Hi', embeddedTweet: 'https://x.com/a/status/1', images: ['/a.png'] })
    expect(writeText).toHaveBeenCalledWith('Hi')
  })
})

describe('copyText and copyImage feature checks', () => {
  it('copyText says so when the browser has no writeText', async () => {
    vi.stubGlobal('navigator', {})
    await expect(copyText('x')).rejects.toThrow('This browser cannot copy text')
  })

  it('copyImage says so when the browser has no clipboard write or no ClipboardItem', async () => {
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('ClipboardItem', class {})
    await expect(copyImage('/a.png')).rejects.toThrow('This browser cannot copy pictures')
    vi.stubGlobal('navigator', { clipboard: { write: vi.fn() } })
    vi.stubGlobal('ClipboardItem', undefined)
    await expect(copyImage('/a.png')).rejects.toThrow('This browser cannot copy pictures')
  })
})

describe('copyImage', () => {
  // The ClipboardItem stub keeps its data; the PNG promise is awaited the way the browser does.
  async function copied(response, { toBlob } = {}) {
    const write = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    const bitmap = vi.fn().mockResolvedValue({ width: 3, height: 2 })
    vi.stubGlobal('createImageBitmap', bitmap)
    const canvas = { getContext: () => ({ drawImage: vi.fn() }), toBlob: toBlob || ((cb, type) => cb(new Blob(['png'], { type }))) }
    vi.spyOn(document, 'createElement').mockReturnValue(canvas)
    let error
    await copyImage('/a.jpg').catch((e) => { error = e })
    const data = write.mock.calls[0]?.[0][0].data
    const types = data ? Object.keys(data) : []
    const blob = data ? await data['image/png'] : undefined
    return { types, blob, bitmap, canvas, error }
  }

  afterEach(() => vi.restoreAllMocks())

  it('writes a PNG as it is under image/png, without the canvas', async () => {
    const png = new Blob(['x'], { type: 'image/png' })
    const r = await copied({ ok: true, blob: async () => png })
    expect(r.types).toEqual(['image/png'])
    expect(r.blob).toBe(png)
    expect(r.bitmap).not.toHaveBeenCalled()
  })

  it('converts another type through the canvas and writes image/png', async () => {
    const jpg = new Blob(['x'], { type: 'image/jpeg' })
    const toBlob = vi.fn((cb, type) => cb(new Blob(['png'], { type })))
    const r = await copied({ ok: true, blob: async () => jpg }, { toBlob })
    expect(r.bitmap).toHaveBeenCalledWith(jpg)
    expect(r.canvas.width).toBe(3)
    expect(r.canvas.height).toBe(2)
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png')
    expect(r.types).toEqual(['image/png'])
    expect(r.blob.type).toBe('image/png')
  })

  it('rejects with "Could not load the image" when the response is not OK', async () => {
    const write = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))
    await copyImage('/missing.png').catch(() => {})
    const item = write.mock.calls[0][0][0]
    await expect(item.data['image/png']).rejects.toThrow('Could not load the image')
  })
})
