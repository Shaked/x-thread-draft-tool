import { describe, expect, it } from 'vitest'
import { anchorMark, marksOf } from '../../src/utils/markAnchor.js'

describe('anchorMark (docs/plans/draft-marks.md 4.2)', () => {
  it('ok: the text at the stored range is the quote', () => {
    expect(anchorMark('one two three', { start: 4, end: 7, quote: 'two' })).toEqual({ status: 'ok', start: 4, end: 7 })
  })

  it('moved: the quote is elsewhere, so the offsets are the new ones', () => {
    expect(anchorMark('say: one two three', { start: 4, end: 7, quote: 'two' })).toEqual({ status: 'moved', start: 9, end: 12 })
  })

  it('moved: of several occurrences it takes the one that starts nearest the stored start', () => {
    const text = 'ab xx ab xx ab xx ab' // xx at 3, 9 and 15; ab at 0, 6, 12 and 18
    expect(anchorMark(text, { start: 10, end: 12, quote: 'xx' })).toEqual({ status: 'moved', start: 9, end: 11 })
    expect(anchorMark(text, { start: 16, end: 18, quote: 'ab' })).toEqual({ status: 'moved', start: 18, end: 20 })
  })

  it('moved: on a tie the earlier occurrence wins', () => {
    expect(anchorMark('--xx--xx--', { start: 4, end: 6, quote: 'xx' })).toEqual({ status: 'moved', start: 2, end: 4 }) // 2 and 6 are both 2 away
    expect(anchorMark('ab xx ab xx ab', { start: 6, end: 8, quote: 'xx' })).toEqual({ status: 'moved', start: 3, end: 5 }) // 3 is 3 away, 9 is 3 away
  })

  it('moved: occurrences may overlap', () => {
    expect(anchorMark('aaaa', { start: 2, end: 4, quote: 'aaa' })).toEqual({ status: 'moved', start: 1, end: 4 }) // 0 and 1: 1 is nearer to 2
  })

  it('stale: the quote is not in the text, and the stored offsets come back unchanged', () => {
    expect(anchorMark('one two three', { start: 4, end: 9, quote: 'seven' })).toEqual({ status: 'stale', start: 4, end: 9 })
  })

  it('stale: an empty quote or a text that is not a string never matches', () => {
    expect(anchorMark('abc', { start: 0, end: 1, quote: '' }).status).toBe('stale')
    expect(anchorMark(undefined, { start: 0, end: 1, quote: 'a' }).status).toBe('stale')
  })

  it('Hebrew with niqqud: the quote is compared code unit by code unit, so a different pointing is not the same text', () => {
    const text = 'שָׁלוֹם עולם'
    const quote = text.slice(0, text.indexOf(' '))
    expect(quote.length).toBeGreaterThan(4) // the marks (points) are code units of their own
    expect(anchorMark(text, { start: 0, end: quote.length, quote })).toEqual({ status: 'ok', start: 0, end: quote.length })
    expect(anchorMark('שלום עולם', { start: 0, end: quote.length, quote }).status).toBe('stale') // the pointing was removed
    expect(anchorMark(`היי, ${text}`, { start: 0, end: quote.length, quote })).toEqual({ status: 'moved', start: 5, end: 5 + quote.length })
  })

  it('offsets are UTF-16 code units: an emoji counts as two, so the word after it starts two later', () => {
    const text = '👩‍💻 שלום עולם' // woman technologist: 5 code units (2 + joiner + 2), then a space
    expect(text.indexOf('שלום')).toBe(6)
    expect(anchorMark(text, { start: 6, end: 10, quote: 'שלום' })).toEqual({ status: 'ok', start: 6, end: 10 })
    // The start counted in code points (3) instead of code units is wrong, and the nearest occurrence repairs it.
    expect(anchorMark(text, { start: 3, end: 7, quote: 'שלום' })).toEqual({ status: 'moved', start: 6, end: 10 })
    // An emoji in the quote is as long as its code units.
    expect(anchorMark('x 😀 y', { start: 2, end: 4, quote: '😀' })).toEqual({ status: 'ok', start: 2, end: 4 })
    expect(anchorMark('😀 x 😀', { start: 3, end: 5, quote: '😀' })).toEqual({ status: 'moved', start: 5, end: 7 })
  })
})

describe('marksOf', () => {
  const posts = [{ id: 'a', text: 'first post here' }, { id: 'b', text: 'second post' }, { id: 'c', text: 'לא נוגע' }]
  const mark = (overrides) => ({ id: 'm', post_id: 'a', kind: 'hebrew', start: 0, end: 5, quote: 'first', note: '', ...overrides })

  it('adds the status and the 1-based post_index in draft order', () => {
    const [one, two, three] = marksOf(posts, [mark({ id: '1' }), mark({ id: '2', post_id: 'b', start: 0, end: 4, quote: 'post' }), mark({ id: '3', post_id: 'c', start: 3, end: 7, quote: 'נוגע' })])
    expect(one).toMatchObject({ id: '1', status: 'ok', post_index: 1, start: 0, end: 5 })
    expect(two).toMatchObject({ id: '2', status: 'moved', post_index: 2, start: 7, end: 11 })
    expect(three).toMatchObject({ id: '3', status: 'ok', post_index: 3 })
  })

  it('gone: the post no longer exists, the offsets stay, and post_index is null', () => {
    const [gone] = marksOf(posts, [mark({ post_id: 'removed', start: 3, end: 8 })])
    expect(gone).toMatchObject({ status: 'gone', post_index: null, start: 3, end: 8 })
  })

  it('stale: the post exists but no longer holds the quote', () => {
    const [stale] = marksOf(posts, [mark({ quote: 'vanished', start: 1, end: 9 })])
    expect(stale).toMatchObject({ status: 'stale', post_index: 1, start: 1, end: 9 })
  })

  it('sorts by post order, then start, with gone marks last, and does not change its input', () => {
    const input = [mark({ id: 'g', post_id: 'removed' }), mark({ id: 'b2', post_id: 'b', start: 7, end: 11, quote: 'post' }), mark({ id: 'a2', start: 6, end: 10, quote: 'post' }), mark({ id: 'a1' })]
    const copy = JSON.parse(JSON.stringify(input))
    expect(marksOf(posts, input).map((one) => one.id)).toEqual(['a1', 'a2', 'b2', 'g'])
    expect(input).toEqual(copy)
  })

  it('treats a post with no text (an embed only) as empty and posts that are not an array as none', () => {
    expect(marksOf([{ id: 'a', text: undefined }], [mark()])[0]).toMatchObject({ status: 'stale', post_index: 1 })
    expect(marksOf(undefined, [mark()])[0].status).toBe('gone')
  })
})

describe('marksOf with marks that are not on words (docs/plans/mark-media.md 4.2)', () => {
  const posts = [{ id: 'a', text: 'Hello world', images: ['https://i.test/1.png', { url: 'https://i.test/2.png' }], embeddedTweet: 'https://x.com/u/status/1' }]

  it('places an image by its address, the embedded post by its address, and a whole post while the post exists', () => {
    const [image, embed, whole] = marksOf(posts, [
      { id: 'i', post_id: 'a', target: 'image', quote: 'https://i.test/2.png' },
      { id: 'e', post_id: 'a', target: 'embed', quote: 'https://x.com/u/status/1' },
      { id: 'w', post_id: 'a', target: 'post', quote: '' }
    ])
    expect(image).toMatchObject({ id: 'i', status: 'ok', image_index: 2, post_index: 1 })
    expect(embed).toMatchObject({ id: 'e', status: 'ok' })
    expect(whole).toMatchObject({ id: 'w', status: 'ok' })
  })

  it('is stale when the image or the embedded post is no longer in the post, and gone with the post', () => {
    const [image, embed] = marksOf(posts, [
      { id: 'i', post_id: 'a', target: 'image', quote: 'https://i.test/3.png' },
      { id: 'e', post_id: 'a', target: 'embed', quote: 'https://x.com/u/status/2' }
    ])
    expect(image).toMatchObject({ status: 'stale', image_index: null })
    expect(embed.status).toBe('stale')
    expect(marksOf([], [{ id: 'w', post_id: 'a', target: 'post', quote: '' }])[0]).toMatchObject({ status: 'gone', post_index: null })
  })

  it('orders a post\'s marks: words by start, images by place, the embedded post, the whole post, and same-place marks by when they were made', () => {
    const order = marksOf(posts, [
      { id: 'w2', post_id: 'a', target: 'post', quote: '', created_at: '2026-12-27T10:00:02.000Z' },
      { id: 'w1', post_id: 'a', target: 'post', quote: '', created_at: '2026-12-27T10:00:01.000Z' },
      { id: 'e', post_id: 'a', target: 'embed', quote: 'https://x.com/u/status/1' },
      { id: 'i2', post_id: 'a', target: 'image', quote: 'https://i.test/2.png' },
      { id: 'i1', post_id: 'a', target: 'image', quote: 'https://i.test/1.png' },
      { id: 't', post_id: 'a', start: 6, end: 11, quote: 'world' }
    ]).map((mark) => mark.id)
    expect(order).toEqual(['t', 'i1', 'i2', 'e', 'w1', 'w2'])
  })
})
