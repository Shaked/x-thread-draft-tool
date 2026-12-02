import { describe, expect, it, vi, afterEach } from 'vitest'
import { copyPost, copyText, postClipboardParts } from '../../src/utils/clipboard.js'

afterEach(() => vi.unstubAllGlobals())

describe('postClipboardParts', () => {
  const post = { text: 'Hi <b> & "you"\nline2', embeddedTweet: 'https://x.com/a/status/1', images: ['/img/a.png', { url: 'https://h.test/b.jpg' }] }

  it('plain is the text then the link', () => {
    expect(postClipboardParts(post, 'https://app.test').plain).toBe('Hi <b> & "you"\nline2\n\nhttps://x.com/a/status/1')
  })

  it('html has escaped text, the link and every image with an absolute address', () => {
    const { html } = postClipboardParts(post, 'https://app.test')
    expect(html).toContain('Hi &lt;b&gt; &amp; &quot;you&quot;<br>line2')
    expect(html).toContain('<a href="https://x.com/a/status/1">')
    expect(html).toContain('<img src="https://app.test/img/a.png">')
    expect(html).toContain('<img src="https://h.test/b.jpg">')
  })

  it('leaves out what the post does not have', () => {
    expect(postClipboardParts({ text: 'only' }, 'https://app.test')).toEqual({ plain: 'only', html: '<p>only</p>' })
  })
})

describe('writes', () => {
  it('copyText writes the text', async () => {
    const writeText = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await copyText('x')
    expect(writeText).toHaveBeenCalledWith('x')
  })

  it('copyPost writes one item with plain and html', async () => {
    const write = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', class { constructor(data) { this.data = data } })
    await copyPost({ text: 'a', images: [], embeddedTweet: null })
    expect(Object.keys(write.mock.calls[0][0][0].data).sort()).toEqual(['text/html', 'text/plain'])
  })

  it('copyPost rejects when the clipboard refuses, so the caller can show a toast', async () => {
    vi.stubGlobal('navigator', { clipboard: { write: vi.fn().mockRejectedValue(new Error('denied')) } })
    vi.stubGlobal('ClipboardItem', class { constructor() {} })
    await expect(copyPost({ text: 'a' })).rejects.toThrow('denied')
  })
})
