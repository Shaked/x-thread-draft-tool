import { describe, expect, it, vi, afterEach } from 'vitest'
import { copyPost, copyText } from '../../src/utils/clipboard.js'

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
    expect(html).toContain('<a href="https://x.com/a/status/1">')
    expect(html).toContain(`<img src="${window.location.origin}/img/a.png">`)
    expect(html).toContain('<img src="https://h.test/b.jpg">')
  })

  it('leaves out what the post does not have', async () => {
    expect(await written({ text: 'only' })).toMatchObject({ plain: 'only', html: '<p>only</p>' })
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
