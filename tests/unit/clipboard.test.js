import { describe, expect, it, vi, afterEach } from 'vitest'
import { copyDraft, copyImage, copyPost, copyPostText, copyText, draftClipboardParts, draftImageAddresses, draftLinks } from '../../src/utils/clipboard.js'

afterEach(() => vi.unstubAllGlobals())

// The clipboard values are promises of blobs (the write starts at once, #387), so both are awaited.
const blobText = async (value) => { const blob = await value; return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob) }) }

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

describe('draftClipboardParts (Copy all posts)', () => {
  // One empty post (skipped), one Hebrew post with a '<', one post with a link and 2 pictures (one relative, one absolute).
  const posts = [
    { id: 'p1', text: '', images: [], embeddedTweet: null },
    { id: 'p2', text: 'שלום <b>\n"ok"', images: [], embeddedTweet: null },
    { id: 'p3', text: 'Two pics', embeddedTweet: 'https://x.com/a/status/2', images: ['/a.png', { url: 'https://h.test/b.jpg' }] }
  ]
  const origin = 'https://app.test'

  it('plain: i/N per kept post, text, link, image addresses one per line; posts separated by a blank line, ---, a blank line', () => {
    const { count, plain } = draftClipboardParts(posts, origin)
    expect(count).toBe(2)
    expect(plain).toBe([
      '1/2\nשלום <b>\n"ok"',
      '---',
      '2/2\nTwo pics\n\nhttps://x.com/a/status/2\nhttps://app.test/a.png\nhttps://h.test/b.jpg'
    ].join('\n\n'))
  })

  it('html: i/N in bold, the same blocks as Copy post, one <hr> between posts, dir="auto" on the text, the < escaped', () => {
    const { html } = draftClipboardParts(posts, origin)
    expect(html).toBe([
      '<p><b>1/2</b></p><p dir="auto">שלום &lt;b&gt;<br>&quot;ok&quot;</p>',
      '<hr>',
      '<p><b>2/2</b></p><p dir="auto">Two pics</p><p dir="auto"><a href="https://x.com/a/status/2">https://x.com/a/status/2</a></p>',
      '<p><img src="https://app.test/a.png"></p><p><img src="https://h.test/b.jpg"></p>'
    ].join(''))
    expect(html.split('<hr>')).toHaveLength(2)
  })

  it('no posts, or only empty posts, give nothing to copy', () => {
    expect(draftClipboardParts([], origin)).toEqual({ count: 0, plain: '', html: '' })
    expect(draftClipboardParts([posts[0]], origin)).toEqual({ count: 0, plain: '', html: '' })
  })

  it('draftLinks and draftImageAddresses list every link and every picture address, one per item', () => {
    expect(draftLinks(posts)).toEqual(['https://x.com/a/status/2'])
    expect(draftImageAddresses(posts, origin)).toEqual(['https://app.test/a.png', 'https://h.test/b.jpg'])
  })
})

describe('copyDraft', () => {
  it('calls clipboard.write straight from the call, before any await (Safari)', () => {
    const write = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    const pending = copyDraft([{ text: 'a' }])
    expect(write).toHaveBeenCalledTimes(1)
    return pending
  })

  it('writes one item with text/plain and text/html, and returns the number of posts', async () => {
    const write = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    const count = await copyDraft([{ text: 'a' }, { text: '' }, { text: 'b', images: ['/x.png'] }])
    expect(count).toBe(2)
    expect(write).toHaveBeenCalledTimes(1)
    const data = write.mock.calls[0][0][0].data
    expect(Object.keys(data).sort()).toEqual(['text/html', 'text/plain'])
    expect(await blobText(data['text/plain'])).toBe(draftClipboardParts([{ text: 'a' }, { text: 'b', images: ['/x.png'] }]).plain)
  })
})

describe('only http and https addresses are written', () => {
  const posts = [{ id: 'j', text: 'Safe', embeddedTweet: 'javascript:alert(1)', images: ['javascript:alert(2)', '/ok.png'] }]

  it('Copy all posts writes neither javascript: link nor javascript: picture, in the text or the HTML', async () => {
    const write = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    await copyDraft(posts)
    const data = write.mock.calls[0][0][0].data
    const plain = await blobText(data['text/plain'])
    const html = await blobText(data['text/html'])
    expect(plain).not.toContain('javascript:')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('&lt;a href')
    expect(plain).toBe(`1/1\nSafe\n${window.location.origin}/ok.png`)
  })

  it('Copy post writes neither javascript: link nor javascript: picture', async () => {
    const write = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    await copyPost(posts[0])
    const data = write.mock.calls[0][0][0].data
    expect(await blobText(data['text/plain'])).not.toContain('javascript:')
    expect(await blobText(data['text/html'])).not.toContain('javascript:')
  })

  it('a data:image picture is kept, a data:text/html link or picture is dropped', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo='
    const html = 'data:text/html,<script>alert(1)</script>'
    const posts = [{ id: 'd', text: 'x', embeddedTweet: html, images: [png, html] }]
    expect(draftLinks(posts, 'https://app.test')).toEqual([])
    expect(draftImageAddresses(posts, 'https://app.test')).toEqual([png])
  })

  it('draftLinks and draftImageAddresses drop the javascript: entries', () => {
    expect(draftLinks(posts, 'https://app.test')).toEqual([])
    expect(draftImageAddresses(posts, 'https://app.test')).toEqual(['https://app.test/ok.png'])
  })
})

describe('private images in copied posts (#387)', () => {
  const UID = '11111111-1111-4111-8111-111111111111'
  const DID = '22222222-2222-4222-8222-222222222222'
  const PRIVATE = `https://s1.private.blob.vercel-storage.com/drafts/${UID}/${DID}/a.png`

  it('embeds the bytes of a private image, fetched through the app, and leaves other images alone', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }) })
    vi.stubGlobal('fetch', fetchMock)
    const { html, plain } = await written({ text: 'hi', images: [PRIVATE, 'https://h.test/b.jpg'] })
    expect(plain).toBe('hi')
    expect(plain).not.toContain('data:')
    expect(fetchMock).toHaveBeenCalledWith(`/api/images/${UID}/${DID}/a.png`)
    expect(html).toMatch(/<img src="data:image\/png;base64,/)
    expect(html).not.toContain('private.blob.vercel-storage.com')
    expect(html).toContain('<img src="https://h.test/b.jpg">')
  })

  it('copyDraft: text/plain keeps the stored address and has no data address; text/html embeds the bytes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }) }))
    const write = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    await copyDraft([{ text: 'hi', images: [PRIVATE] }])
    const data = write.mock.calls[0][0][0].data
    const plain = await blobText(data['text/plain'])
    const html = await blobText(data['text/html'])
    expect(plain).not.toContain('data:')
    expect(plain).toContain(PRIVATE)
    expect(html).toContain('data:image/png;base64')
  })

  it('keeps the stored address when the picture cannot be fetched', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))
    const { html } = await written({ text: 'hi', images: [PRIVATE] })
    expect(html).toContain(PRIVATE)
  })
})
