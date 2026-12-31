// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { carol, db } from './helpers/lock-draft.js'
import { body, draft, list, made, patch, post, resolve, rows, useMarksSetup } from './helpers/marks.js'

useMarksSetup()

const IMAGE_1 = 'https://img.test/one.png'
const IMAGE_2 = 'https://img.test/two.png'
const EMBED = 'https://x.com/someone/status/1234567890'

const setPosts = (posts) => db.pg.query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify(posts)])
const withMedia = () =>
  setPosts([
    { id: 'p1', text: 'Hello brave new world, hello again', images: [IMAGE_1, { url: IMAGE_2 }], embeddedTweet: EMBED },
    { id: 'p2', text: 'שלום עולם', images: [], embeddedTweet: null }
  ])
const error = async (res) => (await res.json()).error

beforeEach(withMedia)

describe('requests on a post', () => {
  it('uses the same retry contract for words, distinguishing repeated quotes and rejecting a different draft', async () => {
    const posts = [{ id: 'p1', text: 'echo and echo', images: [] }]
    await setPosts(posts)
    const request_id = crypto.randomUUID()
    const spec = { request_id, post_id: 'p1', start: 0, end: 4, quote: 'echo', kind: 'shorter' }
    const first = await made(spec)
    expect(await made(spec)).toEqual(first)
    expect((await post({ ...spec, start: 9, end: 13 })).status).toBe(409)
    expect((await post({ ...spec, quote: 'and', start: 5, end: 8 })).status).toBe(409)
    const other = await db.insertDraft(carol.id, { title: 'Another', posts })
    expect((await post(spec, { id: other.id })).status).toBe(409)
    expect(await rows(other.id)).toEqual([])
    expect(await rows()).toHaveLength(1)
    const shifted = { ...spec, request_id: crypto.randomUUID(), start: 8, end: 12 }
    expect(await made(shifted)).toMatchObject({ start: 9, end: 13 })
    expect(await made(shifted)).toMatchObject({ id: shifted.request_id, start: 9, end: 13 })
    expect(await rows()).toHaveLength(2)
  })

  it('keeps a separate id for each tap and returns the same mark for retries, even after an image moves', async () => {
    const request_id = crypto.randomUUID()
    const data = { request_id, post_id: 'p1', target: 'image', image: IMAGE_2, kind: 'diagram', note: 'שלבים', options: { direction: 'rtl' } }
    const first = await made(data)
    expect(first).toMatchObject({ id: request_id, image_index: 2 })
    expect(await made(data)).toEqual(first)
    await setPosts([{ id: 'p1', images: [IMAGE_2, IMAGE_1] }])
    expect(await made(data)).toMatchObject({ id: request_id, image_index: 1 })
    for (const patch of [{ image: IMAGE_1 }, { post_id: 'p2' }, { target: 'post', image: undefined }, { note: 'other' }, { options: { direction: 'ltr' } }]) {
      const res = await post({ ...data, ...patch })
      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe('request_conflict')
    }
    const second = await made({ ...data, request_id: crypto.randomUUID() })
    expect(await rows()).toHaveLength(2)
    expect((await resolve([first.id])).status).toBe(200)
    expect((await db.pg.query('select id from mark_history where id = $1', [first.id])).rows).toHaveLength(0)
    const replay = await post(data)
    expect(replay.status).toBe(409)
    expect((await replay.json()).code).toBe('request_conflict')
    expect((await rows()).map(mark => mark.id)).toEqual([second.id])
  })

  it('requires a valid retry id and checks the embed address the writer saw', async () => {
    const data = { post_id: 'p1', target: 'embed', kind: 'remove', request_id: crypto.randomUUID() }
    expect((await post(data)).status).toBe(400)
    expect((await post({ ...data, embed: EMBED, request_id: 'bad' })).status).toBe(400)
    expect((await post({ ...data, embed: EMBED + '0' })).status).toBe(409)
    const saved = await made({ ...data, embed: EMBED })
    await setPosts([{ id: 'p1', images: [], embeddedTweet: EMBED + '0' }])
    expect(await made({ ...data, embed: EMBED })).toMatchObject({ id: saved.id, status: 'stale', quote: EMBED })
    expect(await rows()).toHaveLength(1)
  })

  it('links only one unambiguous search and embed on the same post and clears one independent request', async () => {
    const add = (kind, note = '', post_id = 'p1') => made({ post_id, target: 'post', kind, note })
    const first = await add('add_image', 'תמונה ראשונה')
    const second = await add('add_image', 'The launch')
    const mine = await add('find_mine', 'ההשקה שלי')
    const unrelated = await add('add_embed', '', 'p2')
    const embed = await add('add_embed')
    const read = async () => (await (await list()).json()).marks
    expect(await read()).toMatchObject([
      { id: first.id, note: 'תמונה ראשונה' },
      { id: second.id, note: 'The launch' },
      { id: mine.id, linked_mark_id: embed.id },
      { id: embed.id, linked_mark_id: mine.id },
      { id: unrelated.id }
    ])
    expect((await read()).at(-1)).not.toHaveProperty('linked_mark_id')
    expect((await (await resolve([first.id])).json()).open).toBe(4)
    expect((await read()).map((mark) => mark.id)).toEqual([second.id, mine.id, embed.id, unrelated.id])
    await add('find_mine')
    expect((await read()).every((mark) => !mark.linked_mark_id)).toBe(true)
  })
})

describe('creating marks that are not on words', () => {
  it('marks an image by its address, with its place among the post\'s images and no range', async () => {
    const mark = await made({ post_id: 'p1', target: 'image', image: IMAGE_2, kind: 'remove' })
    expect(mark).toMatchObject({ post_id: 'p1', post_index: 1, target: 'image', kind: 'remove', quote: IMAGE_2, start: null, end: null, image_index: 2, options: null, status: 'ok' })
    const [row] = await rows()
    expect(row).toMatchObject({ target: 'image', start_at: 0, end_at: 1, quote: IMAGE_2, options: null })
  })

  it('marks the embedded post, storing its address, and a whole post with an empty quote', async () => {
    const embed = await made({ post_id: 'p1', target: 'embed', kind: 'note', note: 'is this the right one?' })
    expect(embed).toMatchObject({ target: 'embed', kind: 'note', quote: EMBED, note: 'is this the right one?', status: 'ok' })
    expect(embed).not.toHaveProperty('image_index')
    const request = await made({ post_id: 'p2', target: 'post', kind: 'add_image', note: 'a photo of the sea' })
    expect(request).toMatchObject({ post_id: 'p2', post_index: 2, target: 'post', kind: 'add_image', quote: '', start: null, end: null, status: 'ok' })
  })

  it('stores a diagram\'s language and direction, with the defaults for what is not sent', async () => {
    const full = await made({ post_id: 'p2', target: 'post', kind: 'diagram', note: 'idea, draft, post', options: { language: 'he', direction: 'rtl' } })
    expect(full.options).toEqual({ language: 'he', direction: 'rtl' })
    const half = await made({ post_id: 'p1', target: 'image', image: IMAGE_1, kind: 'diagram', options: { direction: 'ttb' } })
    expect(half.options).toEqual({ language: 'post', direction: 'ttb' })
    const none = await made({ post_id: 'p1', target: 'post', kind: 'diagram' })
    expect(none.options).toEqual({ language: 'post', direction: 'reading' })
  })

  it('lists marks on words first in a post, then its images in image order, its embedded post and the whole post', async () => {
    const whole = await made({ post_id: 'p1', target: 'post', kind: 'find_mine' })
    const embed = await made({ post_id: 'p1', target: 'embed', kind: 'remove' })
    const second = await made({ post_id: 'p1', target: 'image', image: IMAGE_2, kind: 'remove' })
    const first = await made({ post_id: 'p1', target: 'image', image: IMAGE_1, kind: 'note', note: 'too dark' })
    const words = await made(body('p1', 'brave'))
    const other = await made({ post_id: 'p2', target: 'post', kind: 'add_embed' })
    const got = await (await list()).json()
    expect(got.marks.map((mark) => mark.id)).toEqual([words.id, first.id, second.id, embed.id, whole.id, other.id])
    expect(Object.keys(got.kinds).sort()).toEqual(['add_embed', 'find_mine', 'hebrew', 'note', 'remove'])
    expect(got.kinds.find_mine).toMatchObject({ label: 'Find in my X posts', label_he: 'לחפש בפוסטים שלי' })
  })
})

describe('validation of targets (400)', () => {
  const refused = async (data, words) => {
    const res = await post(data)
    expect(res.status, JSON.stringify(data)).toBe(400)
    expect(await error(res)).toContain(words)
  }

  it('refuses an unknown target, and a kind that is not for the target', async () => {
    await refused({ post_id: 'p1', target: 'video', kind: 'note', note: 'x' }, 'target must be one of text, image, embed, post')
    await refused({ post_id: 'p1', target: 'image', image: IMAGE_1, kind: 'hebrew' }, 'kind must be one of note, remove, diagram (a mark on an image)')
    await refused({ post_id: 'p1', target: 'embed', kind: 'add_image' }, 'kind must be one of note, remove (a mark on the embedded post)')
    await refused({ post_id: 'p1', target: 'post', kind: 'remove' }, 'kind must be one of note, add_image, add_gif, add_embed, find_mine, diagram, post_length (a mark on a whole post)')
    await refused({ ...body('p1', 'brave'), kind: 'post_length' }, 'kind must be one of hebrew, voice, shorter, clearer, note (a mark on words)')
    await refused({ ...body('p1', 'brave'), kind: 'remove' }, 'kind must be one of hebrew, voice, shorter, clearer, note (a mark on words)')
  })

  it('refuses a range on a mark that is not on words, an image on any other mark, and an image mark with no image', async () => {
    await refused({ post_id: 'p1', target: 'post', kind: 'add_image', start: 0, end: 5, quote: 'Hello' }, 'A mark on a whole post has no start, end or quote.')
    await refused({ post_id: 'p1', target: 'embed', kind: 'remove', image: IMAGE_1 }, 'image is only for a mark on an image.')
    await refused({ post_id: 'p1', target: 'image', kind: 'remove' }, "image must be the image's address")
    await refused({ post_id: 'p1', target: 'image', kind: 'remove', image: 'x'.repeat(1001) }, "image must be the image's address")
  })

  it('refuses options on a kind that is not diagram, and options a diagram does not know', async () => {
    await refused({ post_id: 'p1', target: 'post', kind: 'add_image', options: { language: 'he' } }, 'options are only for a diagram mark.')
    await refused({ post_id: 'p1', target: 'post', kind: 'diagram', options: 'rtl' }, 'options must be an object')
    await refused({ post_id: 'p1', target: 'post', kind: 'diagram', options: { language: 'fr' } }, 'options.language must be one of post, he, en')
    await refused({ post_id: 'p1', target: 'post', kind: 'diagram', options: { direction: 'up' } }, 'options.direction must be one of reading, rtl, ltr, ttb')
    await refused({ post_id: 'p1', target: 'post', kind: 'diagram', options: { colour: 'red' } }, 'options take only language and direction.')
  })

  it('needs a note for a note mark on any target', async () => {
    await refused({ post_id: 'p1', target: 'embed', kind: 'note' }, 'A note mark needs a note.')
  })
})

describe('what the post holds (409 stale_media and the status)', () => {
  it('refuses an image the post does not hold and an embedded post the post does not have', async () => {
    const image = await post({ post_id: 'p1', target: 'image', image: 'https://img.test/other.png', kind: 'remove' })
    expect(image.status).toBe(409)
    expect(await image.json()).toMatchObject({ code: 'stale_media', error: 'The post does not hold this image any more.' })
    const embed = await post({ post_id: 'p2', target: 'embed', kind: 'remove' })
    expect(embed.status).toBe(409)
    expect(await embed.json()).toMatchObject({ code: 'stale_media', error: 'The post has no embedded post.' })
    expect(await rows()).toEqual([])
  })

  it('an image that leaves the post makes its mark stale, one that moves changes image_index, and an embed that changes is stale', async () => {
    const image = await made({ post_id: 'p1', target: 'image', image: IMAGE_2, kind: 'remove' })
    const embed = await made({ post_id: 'p1', target: 'embed', kind: 'remove' })
    const whole = await made({ post_id: 'p1', target: 'post', kind: 'add_image' })
    await setPosts([{ id: 'p1', text: 'Hello', images: [IMAGE_2], embeddedTweet: 'https://x.com/other/status/1' }])
    let marks = (await (await list()).json()).marks
    expect(marks.find((mark) => mark.id === image.id)).toMatchObject({ status: 'ok', image_index: 1 })
    expect(marks.find((mark) => mark.id === embed.id).status).toBe('stale')
    expect(marks.find((mark) => mark.id === whole.id).status).toBe('ok')
    await setPosts([{ id: 'p1', text: 'Hello', images: [], embeddedTweet: null }])
    marks = (await (await list()).json()).marks
    expect(marks.find((mark) => mark.id === image.id)).toMatchObject({ status: 'stale', image_index: null })
    await setPosts([{ id: 'p9', text: 'Hello', images: [], embeddedTweet: null }])
    marks = (await (await list()).json()).marks
    expect(marks.map((mark) => mark.status)).toEqual(['gone', 'gone', 'gone'])
  })
})

describe('PATCH of a mark that is not on words', () => {
  it('changes the kind within the target, the note and the options, and keeps the target', async () => {
    const mark = await made({ post_id: 'p1', target: 'image', image: IMAGE_1, kind: 'remove' })
    const toDiagram = await patch(mark.id, { kind: 'diagram', note: 'steps: A, B' })
    expect(toDiagram.status).toBe(200)
    expect((await toDiagram.json()).mark).toMatchObject({ target: 'image', kind: 'diagram', note: 'steps: A, B', options: { language: 'post', direction: 'reading' }, quote: IMAGE_1 })
    const options = await patch(mark.id, { options: { language: 'en', direction: 'ltr' } })
    expect((await options.json()).mark.options).toEqual({ language: 'en', direction: 'ltr' })
    const kept = await patch(mark.id, { note: 'steps: A, B, C' })
    expect((await kept.json()).mark.options).toEqual({ language: 'en', direction: 'ltr' })
    const back = await patch(mark.id, { kind: 'remove' })
    expect((await back.json()).mark).toMatchObject({ kind: 'remove', options: null })
    expect((await rows())[0].options).toBeNull()
  })

  it('refuses a kind of another target, a range, and options on a kind that is not diagram', async () => {
    const mark = await made({ post_id: 'p1', target: 'post', kind: 'add_image' })
    for (const [data, words] of [
      [{ kind: 'remove' }, 'kind must be one of note, add_image, add_gif, add_embed, find_mine, diagram, post_length (a mark on a whole post)'],
      [{ start: 0, end: 5, quote: 'Hello' }, 'A mark on a whole post has no start, end or quote.'],
      [{ options: { language: 'he' } }, 'options are only for a diagram mark.'],
      [{ kind: 'note' }, 'A note mark needs a note.']
    ]) {
      const res = await patch(mark.id, data)
      expect(res.status, JSON.stringify(data)).toBe(400)
      expect(await error(res)).toContain(words)
    }
    expect((await rows())[0]).toMatchObject({ kind: 'add_image', options: null })
  })
})
