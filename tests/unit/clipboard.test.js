import { describe, expect, it } from 'vitest'
import { postHtml, postPlainText } from '../../src/utils/clipboard.js'

// Copy post (#662): the plain text and the HTML that go on the clipboard together.
describe('clipboard post formats', () => {
  const post = {
    text: 'Line one\nLine <two> & "three"',
    embeddedTweet: 'https://x.com/a/status/1',
    images: ['https://blob.example/a.png', { url: 'https://blob.example/b.jpg' }]
  }

  it('plain text is the text, then the link', () => {
    expect(postPlainText(post)).toBe('Line one\nLine <two> & "three"\n\nhttps://x.com/a/status/1')
    expect(postPlainText({ text: 'only text', images: [] })).toBe('only text')
    expect(postPlainText({ text: '', embeddedTweet: 'https://x.com/b' })).toBe('https://x.com/b')
  })

  it('HTML has the escaped text, the link and every image in order', () => {
    expect(postHtml(post)).toBe(
      '<p dir="auto">Line one<br>Line &lt;two&gt; &amp; &quot;three&quot;</p>' +
        '<p><a href="https://x.com/a/status/1">https://x.com/a/status/1</a></p>' +
        '<p><img src="https://blob.example/a.png" alt=""></p>' +
        '<p><img src="https://blob.example/b.jpg" alt=""></p>'
    )
  })

  it('an empty post gives empty strings', () => {
    expect(postPlainText({})).toBe('')
    expect(postHtml({})).toBe('')
  })
})
