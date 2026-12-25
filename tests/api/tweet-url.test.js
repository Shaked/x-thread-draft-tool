// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { isQuotedPost } from '../../server/tweet-url.js'

describe('isQuotedPost', () => {
  it('takes what the editor shows as a quoted post, also a share link', () => {
    for (const url of ['https://x.com/a/status/1', 'https://x.com/a/status/1?s=20', 'https://mobile.twitter.com/a/status/1', 'https://x.com/i/web/status/1']) expect(isQuotedPost(url)).toBe(true)
  })

  it('refuses another site, another scheme and a very long address', () => {
    for (const url of ['http://x.com/a/status/1', 'javascript:alert(1)', 'https://x.com.evil.com/a/status/1', 'https://evil.com/x.com/status/1', null]) expect(isQuotedPost(url)).toBe(false)
    expect(isQuotedPost(`https://x.com/${'status/1'.repeat(400)} `)).toBe(false)
  })
})
