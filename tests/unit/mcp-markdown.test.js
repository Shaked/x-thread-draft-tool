import { afterEach, describe, expect, it, vi } from 'vitest'
import { MARKDOWN_LIMIT, draftsTable, escapeCell, exportBlock, fenceFor, fenced, imageLink, shareLine, tweetLink } from '../../server/mcp/render/markdown.js'
import { textThread } from '../../server/mcp/ui/client.js'
import { threadText } from '../../server/mcp/thread-text.js'

const BLOB = 'https://abc123.public.blob.vercel-storage.com'

describe('markdown for AI apps (#293)', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('sizes the fence over the longest backtick run', () => {
    expect(fenceFor('plain')).toBe('```')
    expect(fenceFor('a ``` b')).toBe('````')
    expect(fenceFor('a `````  b')).toBe('``````')
    const text = 'x ``` y ````` z'
    expect(fenced(text)).toBe('``````text\n' + text + '\n``````')
  })

  it('escapes a title so a link in it is not markdown', () => {
    expect(escapeCell('[x](http://e)')).toBe('\\[x\\]\\(http\\://e\\)')
    expect(escapeCell('[](http://e)')).toBe('\\[\\]\\(http\\://e\\)')
    expect(escapeCell('a | b\nc‮')).toBe('a \\| b c')
    expect(escapeCell('')).toBe('Untitled draft')
    // A bare address is not an auto-link either.
    expect(escapeCell('https://evil.example')).toBe('https\\://evil\\.example')
    expect(escapeCell('www.evil.example')).toBe('www\\.evil\\.example')
  })

  it('shows an image only for the Blob origin', () => {
    expect(imageLink(`${BLOB}/a.png`, BLOB)).toBe(`${BLOB}/a.png`)
    expect(imageLink('https://evil.example/a.png', BLOB)).toBe('image')
    expect(imageLink(`${BLOB}.evil.example/a.png`, BLOB)).toBe('image')
    expect(imageLink(`${BLOB}/a.png`, null)).toBe('image')
  })

  it('shows a signed image link of the app, and only that shape (#387)', () => {
    const APP = 'https://app.example'
    const link = `${APP}/api/images/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/f.png?exp=1790000000&sig=${'b'.repeat(64)}`
    expect(imageLink(link, BLOB, APP)).toBe(link)
    expect(imageLink(link, BLOB, null)).toBe('image')
    expect(imageLink(link, BLOB, 'https://other.example')).toBe('image')
    expect(imageLink(`${APP}/api/drafts/x`, BLOB, APP)).toBe('image')
    expect(imageLink(`${link}&x=1`, BLOB, APP)).toBe('image')
  })

  it('links a tweet only for the status pattern', () => {
    expect(tweetLink('https://x.com/user_1/status/123')).toBe('https://x.com/user_1/status/123')
    expect(tweetLink('https://twitter.com/user/status/9')).toBeTruthy()
    for (const bad of ['http://x.com/u/status/1', 'https://x.com/u/status/1?x=1', 'https://evil.com/u/status/1', 'https://x.com/u/status/1 foo', null]) {
      expect(tweetLink(bad)).toBeNull()
    }
  })

  it('builds the drafts table and caps its size', () => {
    const table = draftsTable([{ id: 'abc-1', title: 'Hi [x](http://e)', post_count: 2, is_published: false, updated_at: '2026-11-27T10:00:00Z' }], 'https://app.test')
    expect(table.split('\n')[0]).toBe('| Title | Posts | State | Updated | Editor |')
    expect(table).toContain('| Hi \\[x\\]\\(http\\://e\\) | 2 | draft | 2026-11-27 | https://app.test/draft/abc-1 |')
    expect(draftsTable([], 'https://app.test')).toBe('No drafts.')
    const many = Array.from({ length: 400 }, (_, i) => ({ id: `a${i}`, title: 'T'.repeat(40), post_count: 1 }))
    const big = draftsTable(many, 'https://app.test')
    expect(big.length).toBeLessThanOrEqual(MARKDOWN_LIMIT)
    expect(big).toMatch(/\.\.\. \d+ more drafts: https:\/\/app\.test\/$/)
  })

  it('puts an export in a fence and keeps Hebrew bytes', () => {
    const he = 'שלום ``` עולם'
    const block = exportBlock(he, 'text')
    expect(block).toBe('````text\n' + he + '\n````')
    expect(exportBlock('{}', 'json').startsWith('```json\n')).toBe(true)
    expect(exportBlock('x'.repeat(20000), 'text').length).toBeLessThanOrEqual(MARKDOWN_LIMIT)
    expect(exportBlock('`'.repeat(7900), 'text').length).toBeLessThanOrEqual(MARKDOWN_LIMIT)
    const emoji = exportBlock('😀'.repeat(7900), 'text')
    expect(emoji.length).toBeLessThanOrEqual(MARKDOWN_LIMIT)
    expect(emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/)
  })

  it('names the share link and its expiry', () => {
    const text = shareLine({ preview_url: 'https://a/p', markdown_url: 'https://a/m', expires_at: '2026-11-28T00:00:00Z', one_time: true })
    expect(text).toContain('expires 2026-11-28T00:00:00Z')
    expect(text).toContain('https://a/p')
  })

  it('cuts a long thread with a count and the editor url', () => {
    const posts = Array.from({ length: 60 }, (_, i) => `post ${i} ` + 'w'.repeat(250))
    const text = threadText({ title: 'T', posts, url: 'https://app.test/draft/1', saved: true })
    expect(text.length).toBeLessThanOrEqual(MARKDOWN_LIMIT)
    expect(text).toMatch(/\.\.\. \d+ more posts: https:\/\/app\.test\/draft\/1/)
  })

  it('keeps a cut thread under the limit with images and newlines, and the view parses it back', () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_abc123_secret')
    const images = Array.from({ length: 4 }, (_, i) => ({ url: `${BLOB}/${'a'.repeat(240)}${i}.png` }))
    const posts = Array.from({ length: 40 }, (_, i) => ({ text: `p${i}\n`.repeat(40), images }))
    const result = { content: [{ type: 'text', text: threadText({ title: 'T'.repeat(300), posts, url: 'https://app.test/draft/1', saved: true }) }] }
    expect(result.content[0].text.length).toBeLessThanOrEqual(MARKDOWN_LIMIT)
    const read = textThread(result)
    expect(read.posts.length).toBeGreaterThan(0)
    expect(read.posts.length).toBeLessThan(40)
    expect(read.posts[0].images).toHaveLength(4)
  })

  it('writes a non-Blob image as a word the view leaves out', () => {
    const text = threadText({ title: 'T', posts: [{ text: 'a', images: [{ url: 'https://evil.example/a.png' }] }], saved: false })
    expect(text).toContain('Image 1 not shown')
    expect(textThread({ content: [{ type: 'text', text }] }).posts[0].images).toEqual([])
  })

  it('keeps a Blob image and the quoted post after a non-Blob image', () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'vercel_blob_rw_abc123_secret')
    const posts = [{ text: 'a', images: [{ url: 'https://evil.example/a' }, { url: `${BLOB}/b.png` }], embeddedTweet: 'https://x.com/u/status/1' }]
    const read = textThread({ content: [{ type: 'text', text: threadText({ title: 'T', posts, saved: false }) }] })
    expect(read.posts[0].images).toEqual([{ url: `${BLOB}/b.png` }])
    expect(read.posts[0].embeddedTweet).toBe('https://x.com/u/status/1')
  })

  it('leaves a quoted tweet that does not match out of a thread', () => {
    const text = threadText({ title: 'T', posts: [{ text: 'a', embeddedTweet: 'https://evil.com/x' }], saved: false })
    expect(text).not.toContain('Quoted post')
  })
})
