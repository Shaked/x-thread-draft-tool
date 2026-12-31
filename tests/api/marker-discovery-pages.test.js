// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { inflateRawSync } from 'node:zlib'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { carol, db } from './helpers/lock-draft.js'
import { asked, finish, jev, note, padding, scan, used, useDiscoverySetup } from './helpers/marker-discovery.js'
import { add, history, send } from './helpers/marker-kinds.js'
import { draft, made, patch, POSTS, resolve } from './helpers/marks.js'

useDiscoverySetup()

describe('Suggest markers: which notes are read, page by page', () => {
  it('counts all older notes and every mark even when the newest 500 cleared marks have none', async () => {
    const marks = [await note('Where is this from?'), await note('Link the study.')]
    expect((await resolve(marks.map((mark) => mark.id))).status).toBe(200)
    const [kept] = await history()
    await db.pg.query(
      `insert into mark_history (id, user_id, draft_id, kind, target, note, created_at, resolved_at)
        select gen_random_uuid(), $1, $2, 'shorter', 'text', '', now(), now() + interval '1 hour' from generate_series(1, 500)`,
      [kept.user_id, kept.draft_id]
    )
    const ranking = await send('/mark-kinds')
    expect(asked).toEqual([])
    expect(ranking.kinds_used).toEqual([used('shorter', 'Make it shorter', 500), used('note', 'My note', 2)])
    const result = await scan()
    expect(result).toMatchObject({ status: 200, marks: 502, scanned: 2, unmatched: 0, kinds_used: ranking.kinds_used })
    expect(result.suggestions).toEqual([expect.objectContaining({ label: 'Add a source', ask: 'Where is this from', matches: 2 })])
  })

  it('finds overlapping requests across languages and pages, preserving the ranking after Add', async () => {
    const texts = [
      'Use my voice, but keep my first sentence exactly as written.',
      'Leave the opening sentence alone and preserve the line breaks.',
      "Don't rewrite my opening sentence.",
      'Keep the line breaks where I put them.',
      'Make it sound like me.',
      'Something feels off.'
    ]
    const { marker } = await add({ label: 'My request', ask: 'Use two examples.' })
    const old = await note(texts[0], 'voice')
    await resolve([old.id])
    await padding(62)
    await note(texts[1], marker.kind)
    for (const value of texts.slice(2)) await note(value, 'voice')
    await note('', 'voice')
    const { kinds_used, marks } = await send('/mark-kinds')
    expect(asked).toEqual([])
    expect(marks).toBe(69)
    expect(kinds_used).toEqual([used('note', 'My note', 62), used('voice', 'Rephrase like me', 6), { source: 'custom', label: marker.label, kind: marker.kind, marker_id: marker.id, slot: null, count: 1, color: marker.color }])
    const page = await scan()
    expect(page).toMatchObject({ partial: true, total: 68 })
    const result = await finish(page)
    expect(result.kinds_used).toEqual(kinds_used)
    expect(result.suggestions).toHaveLength(2)
    const [opening, lines] = result.suggestions
    expect(opening).toMatchObject({ ask: 'keep my first sentence exactly as written', matches: 3, examples: texts.slice(0, 3), targets: ['text'] })
    expect(lines).toMatchObject({ matches: 2, examples: [texts[1], texts[3]], targets: ['text'] })
    expect(result.unmatched).toBe(2)
    expect(JSON.stringify(asked)).not.toContain('Hello brave new world')
    expect(JSON.stringify(asked)).toContain('Use two examples.')
    expect(JSON.stringify(asked)).not.toContain('My request')
    expect((await add({ label: 'Verbatim', ask: 'Keep the first line verbatim.', targets: opening.targets, from: opening.key })).status).toBe(201)
    const repeated = await finish(await scan())
    expect(repeated.suggestions).toEqual([lines])
    expect(repeated.kinds_used).toEqual(kinds_used)
  })

  it('accepts new user phrases in Hebrew including repeats in one note, without double counting', async () => {
    const texts = ['לשמור על משפט הפתיחה וגם לשמור על מעברי השורות.', 'תשאיר את משפט הפתיחה. תשאיר את משפט הפתיחה.', 'לא לשנות את מעברי השורות.']
    for (const text of texts) await note(text)
    const result = await scan()
    expect(result.suggestions).toHaveLength(2)
    for (const suggestion of result.suggestions) {
      expect(suggestion).toMatchObject({ matches: 2, key: expect.stringMatching(/^note:/), label: expect.stringMatching(/[א-ת]/u) })
      expect(suggestion.examples).toContain(texts[0])
    }
  })

  it('includes every nonblank media note while excluding locked drafts and other accounts', async () => {
    const embed = 'https://x.com/test/status/123'
    const image = 'https://example.test/photo.png'
    const posts = POSTS()
    posts[0].embeddedTweet = embed
    posts[0].images = [image]
    const media = await db.insertDraft(carol.id, { posts })
    await made({ kind: 'note', post_id: 'p1', target: 'image', image, note: 'Show the clock.' }, { id: media.id })
    await made({ kind: 'note', post_id: 'p1', target: 'embed', note: 'לראות את השעון.' }, { id: media.id })
    const locked = await note('Locked saved request.')
    await resolve([locked.id])
    await note('Locked open request.')
    await db.pg.query('update drafts set locked = true where id = $1', [draft.id])
    const stranger = await db.insertUser({ github_id: 102, login: 'other-writer' })
    const other = await db.insertDraft(stranger.id, { posts: POSTS() })
    await note('Other account request.', 'note', { id: other.id, cookie: await db.cookieFor(stranger) })
    const result = await scan()
    expect(result).toMatchObject({ total: 2, marks: 2, scanned: 2, kinds_used: [used('note', 'My note', 2)] })
    expect(result.suggestions).toEqual([expect.objectContaining({ matches: 2, targets: ['image', 'embed'] })])
    expect(JSON.stringify(asked)).not.toMatch(/Locked |Other account|https:|example\.test|Hello brave/)
  })

  it('resumes after an interrupted or rate-limited page and ignores new notes until the next scan', async () => {
    await note('Show the clock.')
    await padding(16)
    await note('Make the clock visible.')
    const first = await scan()
    expect(first.partial).toBe(true)
    const { progress } = JSON.parse(Buffer.from(first.cursor.split('.')[1], 'base64url').toString())
    const state = inflateRawSync(Buffer.from(progress, 'base64url')).toString()
    expect(state).not.toMatch(/Show the clock|Keep item|brave|My note/)
    expect(first.cursor.length).toBeLessThan(1024)
    jev.mockResolvedValueOnce(new Response('', { status: 503 }))
    expect(await scan(first.cursor)).toMatchObject({ status: 502, code: 'judge_failed' })
    await db.pg.query('update judge_calls set calls = 200 where user_id = $1', [carol.id])
    const sent = asked.length
    expect(await scan(first.cursor)).toMatchObject({ status: 429, code: 'judge_limit' })
    expect(asked).toHaveLength(sent)
    await db.pg.query('delete from judge_calls')
    await note('Show the clock.')
    const next = await finish(await scan(first.cursor))
    expect(next).toMatchObject({ total: 18, scanned: 18, suggestions: [{ matches: 2 }] })
    const retried = await finish(await scan(first.cursor))
    expect(retried.suggestions).toEqual(next.suggestions)
    const fresh = await finish(await scan())
    expect(fresh).toMatchObject({ total: 19, suggestions: [{ matches: 3 }] })
  })

  it('rejects copied, expired or changed scan cursors before sending any data', async () => {
    await padding(16)
    const mark = await note('Show the clock.')
    const first = await scan()
    const stranger = await db.insertUser({ github_id: 103, login: 'different' })
    const cookie = await db.cookieFor(stranger)
    const sent = asked.length
    expect(await scan(first.cursor, { cookie })).toMatchObject({ status: 409, code: 'scan_changed' })
    expect((await send('/mark-kinds', { cookie: 'xt_session=' + first.cursor })).status).toBe(401)
    expect(await scan(first.cursor + '-invalid')).toMatchObject({ status: 409, code: 'scan_changed' })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000)
      expect(await scan(first.cursor)).toMatchObject({ status: 409, code: 'scan_changed' })
    } finally {
      vi.useRealTimers()
    }
    await patch(mark.id, { note: 'Different wording.' })
    expect(await scan(first.cursor)).toMatchObject({ status: 409, code: 'scan_changed' })
    expect(asked).toHaveLength(sent)
    const second = await scan()
    await add({ label: 'New', ask: 'New meaning.' })
    expect((await scan(second.cursor)).code).toBe('scan_changed')
    const third = await scan()
    await db.pg.query('update drafts set locked = true where id = $1', [draft.id])
    expect((await scan(third.cursor)).code).toBe('scan_changed')
  })
})
