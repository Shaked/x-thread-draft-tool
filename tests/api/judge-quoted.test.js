// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { withQuotedText, wordsOf } from '../../server/judge/quoted.js'

describe('the words of a quoted post, for Jev', () => {
  afterEach(() => vi.unstubAllGlobals())
  const html = '<blockquote class="twitter-tweet"><p lang="he" dir="rtl">זירו דיי &amp; מה זה?<br>שורה &quot;שנייה&quot; &#39;x&#39; &#x5d0; <a href="https://t.co/a">pic.twitter.com/a</a></p>&mdash; Someone (@someone) <a href="https://twitter.com/someone/status/1">December 1, 2026</a></blockquote>'

  it('reads the first paragraph, keeps line breaks, and drops tags and the signature', () => {
    expect(wordsOf(html)).toBe('זירו דיי & מה זה?\nשורה "שנייה" \'x\' א pic.twitter.com/a')
    expect(wordsOf('<blockquote></blockquote>')).toBeNull()
    expect(wordsOf(undefined)).toBeNull()
    expect(wordsOf(`<p>${'a'.repeat(5000)}</p>`)).toHaveLength(1500)
    expect(wordsOf('<p>a <b>b</b> < c <i unclosed</p>')).toBe('a b')
    expect(wordsOf(`<p>${'<'.repeat(30000)}</p>`)).toBeNull()
  })

  it('asks X only for posts of X, sends only the address, and leaves a post as it was when X gives nothing', async () => {
    const asked = []
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      asked.push([String(url), init.redirect])
      if (String(url).includes('status%2F2')) throw new Error('down')
      return Response.json({ html })
    }))
    const posts = [
      { id: 'a', text: 'one', embeddedTweet: 'https://x.com/someone/status/1?s=20' },
      { id: 'b', text: 'two', embeddedTweet: 'https://twitter.com/someone/status/2' },
      { id: 'c', text: 'three', embeddedTweet: 'https://evil.example/x.com/someone/status/3' },
      { id: 'd', text: 'four', embeddedTweet: null }
    ]
    const shown = await withQuotedText(posts)
    expect(shown.map((post) => post.quotedText)).toEqual([wordsOf(html), undefined, undefined, undefined])
    expect(asked).toEqual([
      ['https://publish.x.com/oembed?url=https%3A%2F%2Fx.com%2Fsomeone%2Fstatus%2F1&omit_script=1&dnt=true', 'error'],
      ['https://publish.x.com/oembed?url=https%3A%2F%2Ftwitter.com%2Fsomeone%2Fstatus%2F2&omit_script=1&dnt=true', 'error']
    ])
    expect(await withQuotedText([posts[3]])).toEqual([posts[3]])
    // Only the posts that are asked about go to X, and a quoted post with a picture is marked: its picture was not read.
    asked.length = 0
    const one = await withQuotedText(posts, new Set(['a']))
    expect(asked).toHaveLength(1)
    expect(one[0]).toMatchObject({ quotedMedia: true })
    expect(await withQuotedText(posts, new Set(['d']))).toEqual(posts)
  })
})
