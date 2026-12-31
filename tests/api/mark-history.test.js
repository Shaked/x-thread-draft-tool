// @vitest-environment node
// #1170 Task 1: the owner reviews cleared marks and opens one again. Real routes, real SQL (PGlite), sealing on.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { looksSealed } from '../../server/data-crypto.js'
import { carol, db } from './helpers/lock-draft.js'
import { body, draft, list, made, marksPath, patch, resolve, rows, setFlag } from './helpers/marks.js'
import { add, history, send, setKinds, useMarkersSetup } from './helpers/marker-kinds.js'

useMarkersSetup()

const IMAGE = 'https://img.test/one.png'
const EMBED = 'https://x.com/someone/status/1234567890'
const TEXT = 'Hello brave new world, hello again'
const setPosts = (posts) => db.pg.query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify(posts)])
const media = (text = TEXT, extra = {}) => [{ id: 'p1', text, images: [{ url: 'https://img.test/zero.png' }, { url: IMAGE }], embeddedTweet: EMBED, ...extra }, { id: 'p2', text: 'Second', images: [], embeddedTweet: null }]
const closed = (query = '') => send(`${marksPath()}/history${query}`)
const reopen = (id, place) => send(`${marksPath()}/${id}/reopen`, { method: 'POST', body: place })
const open = async () => (await (await list()).json()).marks

beforeEach(() => setPosts(media()))

describe('the history of a draft', () => {
  it('lists what was resolved and dismissed with its own instruction and place, and never what the editor cleaned up', async () => {
    const { marker } = await add({ label: 'Punch', ask: 'Make it punchy', targets: ['text'] })
    const kept = [
      await made(body('p1', 'brave', { kind: marker.kind, note: 'קצר יותר' })),
      await made({ post_id: 'p1', target: 'image', image: IMAGE, kind: 'remove' }),
      await made({ post_id: 'p1', target: 'embed', kind: 'remove' }),
      await made({ post_id: 'p2', target: 'post', kind: 'diagram', options: { language: 'he', direction: 'rtl' } })
    ]
    const joined = await made(body('p1', 'world'))
    await resolve([`${kept[0].id}@${kept[0].revision}`], { as: 'resolved' })
    await resolve(kept.slice(1).map((mark) => mark.id), { as: 'dismissed' })
    await resolve([joined.id], { as: 'cleanup' })
    await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { ask: 'A new instruction' } })

    const answer = await closed()
    expect(answer).toMatchObject({ status: 200, total: 4, more: false })
    const byId = new Map(answer.marks.map((mark) => [mark.id, mark]))
    expect(byId.get(kept[0].id)).toMatchObject({ closed_as: 'resolved', place: 'ok', quote: 'brave', note: 'קצר יותר', post_index: 1, marker: { ask: 'Make it punchy' }, created_at: kept[0].created_at })
    expect(byId.get(kept[1].id)).toMatchObject({ closed_as: 'dismissed', place: 'ok', target: 'image', quote: IMAGE, image_index: 2 })
    expect(byId.get(kept[2].id)).toMatchObject({ place: 'ok', target: 'embed', quote: EMBED })
    expect(byId.get(kept[3].id)).toMatchObject({ place: 'ok', target: 'post', quote: null, post_index: 2, options: { language: 'he', direction: 'rtl' } })
    expect(byId.has(joined.id)).toBe(false)
    expect(await open()).toEqual([])
  })

  it('keeps a sealed check of the words, never the words', async () => {
    const mark = await made(body('p1', 'brave'))
    await resolve([mark.id], { as: 'dismissed' })
    const [row] = await history()
    expect(looksSealed(row.quote_check)).toBe(true)
    expect(JSON.stringify(row)).not.toContain('brave')
  })

  it('says when the words moved, changed or lost their post, and when the place is not known', async () => {
    const mark = await made(body('p1', 'brave new'))
    await resolve([mark.id], { as: 'dismissed' })
    const placeAfter = async (posts) => {
      await setPosts(posts)
      const { place, quote } = (await closed()).marks[0]
      return [place, quote]
    }
    expect(await placeAfter(media('Well, hello brave new world'))).toEqual(['moved', 'brave new'])
    expect(await placeAfter(media('Well, hellobrave new world'))).toEqual(['moved', 'brave new'])
    expect(await placeAfter(media('Hello bold new world'))).toEqual(['stale', null])
    expect(await placeAfter(media().slice(1))).toEqual(['gone', null])
    await db.pg.query('update mark_history set quote_check = null')
    expect(await placeAfter(media())).toEqual(['unknown', null])
    await db.pg.query('update mark_history set post_id = null, start_at = null, end_at = null, closed_as = null')
    expect((await closed()).marks[0]).toMatchObject({ place: 'unknown', closed_as: 'unknown', post_index: null })
  })

  it('pages from the last cleared mark and refuses a bad page', async () => {
    const marks = [await made(body('p1', 'Hello')), await made(body('p1', 'brave')), await made(body('p1', 'world'))]
    for (const mark of marks) await resolve([mark.id], { as: 'dismissed' })
    const ids = marks.map((mark) => mark.id).reverse()
    const first = await closed('?limit=2')
    expect([first.marks.map((mark) => mark.id), first.total, first.more]).toEqual([ids.slice(0, 2), 3, true])
    const last = await closed('?limit=2&offset=2')
    expect([last.marks.map((mark) => mark.id), last.more]).toEqual([ids.slice(2), false])
    for (const query of ['?limit=0', '?limit=101', '?offset=-1', '?limit=two']) expect((await closed(query)).status).toBe(400)
  })

  it('answers only with both flags on, on a draft that is not locked', async () => {
    await setKinds('off')
    expect(await closed()).toMatchObject({ status: 403, code: 'mark_kinds_off' })
    expect(await reopen(crypto.randomUUID())).toMatchObject({ status: 403, code: 'mark_kinds_off' })
    await setKinds('on')
    await setFlag('all', 'off')
    expect(await closed()).toMatchObject({ status: 403, code: 'marks_off' })
    await setFlag('all', 'on')
    await db.pg.query('update drafts set locked = true where id = $1', [draft.id])
    expect(await closed()).toMatchObject({ status: 409, code: 'locked' })
  })
})

describe('opening a cleared mark again', () => {
  it('brings back the same mark once, counts it once, and lets it be cleared again', async () => {
    const mark = await made(body('p1', 'brave', { kind: 'note', note: 'Say it louder' }))
    await resolve([`${mark.id}@${mark.revision}`], { as: 'resolved' })
    await setPosts(media('Oh hello brave new world'))
    const back = await reopen(mark.id)
    expect(back).toMatchObject({ status: 200, mark: { id: mark.id, note: 'Say it louder', kind: 'note', quote: 'brave', start: 9, end: 14, created_at: mark.created_at } })
    expect(await history()).toEqual([])
    expect(await reopen(mark.id)).toMatchObject({ status: 200, mark: { id: mark.id } })
    expect(await rows()).toHaveLength(1)
    const used = await send('/mark-kinds')
    expect(used).toMatchObject({ marks: 1 })
    expect(JSON.stringify(used.kinds_used)).toContain('note')
    await patch(mark.id, { note: 'Quieter' })
    await resolve([mark.id], { as: 'dismissed' })
    expect((await closed()).marks).toMatchObject([{ id: mark.id, note: 'Quieter', closed_as: 'dismissed' }])
  })

  it('brings back an image, an embedded post and a whole post', async () => {
    const marks = [
      await made({ post_id: 'p1', target: 'image', image: IMAGE, kind: 'remove' }),
      await made({ post_id: 'p1', target: 'embed', kind: 'remove' }),
      await made({ post_id: 'p2', target: 'post', kind: 'diagram', options: { language: 'he', direction: 'rtl' } })
    ]
    await resolve(marks.map((mark) => mark.id), { as: 'dismissed' })
    for (const mark of marks) {
      const { mark: back } = await reopen(mark.id)
      expect(back).toMatchObject({ id: mark.id, target: mark.target, quote: mark.quote, options: mark.options })
    }
    expect(await open()).toHaveLength(3)
  })

  it('needs a new place when the words are gone, and takes one', async () => {
    const mark = await made(body('p1', 'brave'))
    await resolve([mark.id], { as: 'dismissed' })
    await setPosts(media('Hello bold new world'))
    expect(await reopen(mark.id)).toMatchObject({ status: 409, code: 'place_needed' })
    expect(await reopen(mark.id, { post_id: 'p1', image: IMAGE })).toMatchObject({ status: 400 })
    expect(await reopen(mark.id, { post_id: 'p1', start: 6, end: 10, quote: 'nope' })).toMatchObject({ status: 409, code: 'stale_text' })
    expect(await reopen(mark.id, { post_id: 'p1', start: 6, end: 10, quote: 'bold', kind: 'voice' })).toMatchObject({ status: 400 })
    expect(await history()).toHaveLength(1)
    expect(await reopen(mark.id, { post_id: 'p1', start: 6, end: 10, quote: 'bold' })).toMatchObject({ status: 200, mark: { id: mark.id, quote: 'bold', kind: 'hebrew' } })
    expect(await history()).toEqual([])
  })

  it('opens a mark of a marker that was removed since, with its old instruction', async () => {
    const { marker } = await add({ label: 'Punch', ask: 'Make it punchy', targets: ['text'] })
    const mark = await made(body('p1', 'brave', { kind: marker.kind }))
    await resolve([mark.id], { as: 'dismissed' })
    await send(`/mark-kinds/${marker.id}`, { method: 'DELETE' })
    expect(await reopen(mark.id)).toMatchObject({ status: 200, mark: { kind: marker.kind, marker: { ask: 'Make it punchy' } } })
  })

  it('knows only marks of this draft that the owner cleared', async () => {
    const mark = await made(body('p1', 'brave'))
    await resolve([mark.id], { as: 'cleanup' })
    expect(await reopen(mark.id)).toMatchObject({ status: 404 })
    const other = await made(body('p1', 'world'))
    await resolve([other.id], { as: 'dismissed' })
    const second = await db.insertDraft(carol.id, { title: 'Second', posts: media() })
    expect(await send(`${marksPath(second.id)}/${other.id}/reopen`, { method: 'POST' })).toMatchObject({ status: 404 })
    expect(await reopen('nope')).toMatchObject({ status: 404 })
    expect(await history()).toHaveLength(2)
  })
})
