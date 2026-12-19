// @vitest-environment node
// docs/plans/draft-marks.md Task 2: the marks routes (section 5), the anchoring they use, the lock cleanup and has_marks in GET /drafts/:id.
// Real route(), real SQL (PGlite). The setup is the lock-draft one (helpers/lock-draft.js): the owner has a user key, so a draft can be locked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The editor's offline copy (IndexedDB): the lock helper forgets it after a lock. An image from a link: never used here.
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { setQueryImpl } from '../../server/db.js'
import { SEALED_RE, deriveKeys, loadMasters, open } from '../../server/data-crypto.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { db, carol, call, lockUpload, useLockDraftSetup } from './helpers/lock-draft.js'

useLockDraftSetup()

const TEXT_1 = 'Hello brave new world, hello again'
const TEXT_2 = 'שלום עולם, זה טקסט בעברית 👩‍💻 ועוד מילה'
const POSTS = () => [
  { id: 'p1', text: TEXT_1, images: [], embeddedTweet: null },
  { id: 'p2', text: TEXT_2, images: [], embeddedTweet: null }
]
const TEXTS = { p1: TEXT_1, p2: TEXT_2 }
const NIL = '00000000-0000-4000-8000-000000000000'

let draft

const setFlag = (audience, value) =>
  db.pg.query(
    "insert into feature_flags (name, audience, value) values ('marks', $1, $2) on conflict (name) do update set audience = excluded.audience, value = excluded.value",
    [audience, value]
  )

beforeEach(async () => {
  await setFlag('all', 'on')
  draft = await db.insertDraft(carol.id, { title: 'Marks', posts: POSTS() })
})

/** The body of a mark on `word` of post `postId`, as the browser sends it. */
const body = (postId, word, extra = {}) => {
  const start = TEXTS[postId].indexOf(word)
  expect(start, `${word} is in ${postId}`).toBeGreaterThanOrEqual(0)
  return { post_id: postId, start, end: start + word.length, quote: word, kind: 'hebrew', ...extra }
}
const marksPath = (id = draft.id) => `/drafts/${id}/marks`
const post = (data, { id = draft.id, ...options } = {}) => call(marksPath(id), { method: 'POST', body: data, ...options })
const patch = (markId, data, { id = draft.id, ...options } = {}) => call(`${marksPath(id)}/${markId}`, { method: 'PATCH', body: data, ...options })
const list = (options = {}) => call(marksPath(options.id ?? draft.id), options)
const resolve = (ids, { id = draft.id, ...options } = {}) => call(`${marksPath(id)}/resolve`, { method: 'POST', body: { ids }, ...options })
const made = async (data, options) => {
  const res = await post(data, options)
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201)
  return (await res.json()).mark
}
const rows = async (id = draft.id) => (await db.pg.query('select * from draft_marks where draft_id = $1 order by created_at, id', [id])).rows
const count = async () => (await db.pg.query('select count(*)::int as n from draft_marks')).rows[0].n
const draftRow = async () => (await db.pg.query('select version, title, posts, updated_at from drafts where id = $1', [draft.id])).rows[0]
const revisionCount = async () => (await db.pg.query('select count(*)::int as n from draft_revisions where draft_id = $1', [draft.id])).rows[0].n

describe('POST, GET, PATCH and resolve', () => {
  it('creates a mark (201), lists it, changes it and clears it', async () => {
    const one = await made(body('p1', 'brave', { note: 'why brave?' }))
    expect(one).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      post_id: 'p1',
      post_index: 1,
      kind: 'hebrew',
      quote: 'brave',
      note: 'why brave?',
      start: 6,
      end: 11,
      status: 'ok',
      created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      updated_at: expect.stringMatching(/Z$/)
    })

    const got = await (await list()).json()
    expect(got).toEqual({
      draft_id: draft.id,
      version: 1,
      marks: [one],
      kinds: { hebrew: expect.objectContaining({ label: 'Fix the Hebrew', label_he: 'לתקן עברית', en: expect.stringContaining('Fix the Hebrew'), he: expect.stringContaining('לתקן') }) }
    })

    const changed = await patch(one.id, { kind: 'shorter', note: '' })
    expect(changed.status).toBe(200)
    const after = (await changed.json()).mark
    expect(after).toMatchObject({ id: one.id, kind: 'shorter', note: '', quote: 'brave', start: 6, end: 11 })
    expect(new Date(after.updated_at).getTime()).toBeGreaterThanOrEqual(new Date(one.updated_at).getTime())

    const cleared = await resolve([one.id])
    expect(cleared.status).toBe(200)
    expect(await cleared.json()).toEqual({ cleared: [one.id], not_found: [], open: 0 })
    expect((await (await list()).json()).marks).toEqual([])
  })

  it('lists marks by post order, then start, with the status of each and Hebrew offsets in UTF-16 units', async () => {
    const late = await made(body('p2', 'ועוד'))
    const second = await made(body('p1', 'again'))
    const first = await made(body('p1', 'Hello'))
    const emoji = await made(body('p2', 'עולם'))
    expect(late.start).toBe(TEXT_2.indexOf('ועוד'))
    const got = (await (await list()).json()).marks
    expect(got.map((one) => one.id)).toEqual([first.id, second.id, emoji.id, late.id])
    expect(got.map((one) => one.post_index)).toEqual([1, 1, 2, 2])
    expect(new Set(got.map((one) => one.status))).toEqual(new Set(['ok']))
  })

  it('answers moved, stale and gone against the text as it is now, and never rewrites the stored offsets', async () => {
    const one = await made(body('p1', 'world'))
    const two = await made(body('p2', 'מילה'))
    const three = await made(body('p1', 'brave'))
    await db.pg.query(
      `update drafts set posts = jsonb_build_array(jsonb_build_object('id', 'p1', 'text', 'Oh, hello world, the end', 'images', '[]'::jsonb, 'embeddedTweet', null)) where id = $1`,
      [draft.id]
    )
    const got = Object.fromEntries((await (await list()).json()).marks.map((mark) => [mark.id, mark]))
    expect(got[one.id]).toMatchObject({ status: 'moved', start: 'Oh, hello world, the end'.indexOf('world'), end: 'Oh, hello world, the end'.indexOf('world') + 5, post_index: 1 })
    expect(got[three.id]).toMatchObject({ status: 'stale', start: 6, end: 11, post_index: 1 })
    expect(got[two.id]).toMatchObject({ status: 'gone', post_index: null })
    expect((await rows()).map((row) => [row.start_at, row.end_at]).sort()).toEqual([[6, 11], [one.start, one.end], [two.start, two.end]].sort())
  })

  it('the kinds of the answer are only the kinds present, each with both languages', async () => {
    expect((await (await list()).json()).kinds).toEqual({})
    await made(body('p1', 'brave', { kind: 'voice' }))
    await made(body('p1', 'again', { kind: 'note', note: 'say it twice' }))
    await made(body('p1', 'Hello', { kind: 'voice' }))
    const { kinds } = await (await list()).json()
    expect(Object.keys(kinds).sort()).toEqual(['note', 'voice'])
    expect(kinds.voice).toEqual({ label: 'Rephrase like me', label_he: 'לנסח כמוני', en: expect.any(String), he: expect.any(String) })
    expect(kinds.note.label).toBe('My note')
  })

  it('PATCH changes the kind or the note alone, or the range with its quote, and sets the status from the text', async () => {
    const one = await made(body('p1', 'brave', { note: 'first' }))
    expect((await (await patch(one.id, { note: 'second' })).json()).mark).toMatchObject({ kind: 'hebrew', note: 'second', start: 6, end: 11 })
    const moved = await (await patch(one.id, { start: 6, end: 17, quote: 'brave new wo' })).json()
    expect(moved.mark).toMatchObject({ quote: 'brave new wo', start: 6, end: 18, status: 'ok' })
    // A range that points at other text is moved to where the quote is, as POST does.
    const again = await (await patch(one.id, { start: 0, end: 5, quote: 'again' })).json()
    expect(again.mark).toMatchObject({ quote: 'again', start: TEXT_1.indexOf('again'), end: TEXT_1.indexOf('again') + 5, note: 'second' })
    expect((await rows())[0]).toMatchObject({ start_at: TEXT_1.indexOf('again'), quote: 'again', note: 'second' })
  })

  it('POST with a range that points at other text stores the offsets where the quote is', async () => {
    const one = await made({ post_id: 'p1', start: 0, end: 5, quote: 'world', kind: 'clearer' })
    expect(one).toMatchObject({ start: TEXT_1.indexOf('world'), end: TEXT_1.indexOf('world') + 5, status: 'ok' })
    expect((await rows())[0]).toMatchObject({ start_at: TEXT_1.indexOf('world'), end_at: TEXT_1.indexOf('world') + 5 })
  })

  it('a write leaves the draft version, text, title and revisions as they were (I1)', async () => {
    const before = { draft: await draftRow(), revisions: await revisionCount() }
    const one = await made(body('p1', 'brave', { note: 'n' }))
    await patch(one.id, { kind: 'note', note: 'changed' })
    await patch(one.id, { start: 6, end: 9, quote: 'bra' })
    await list()
    await resolve([one.id])
    expect({ draft: await draftRow(), revisions: await revisionCount() }).toEqual(before)
    expect((await draftRow()).version).toBe(1)
  })
})

describe('validation (400)', () => {
  const good = () => body('p1', 'brave')
  it.each([
    ['a body that is not an object', null, 'Body must be a JSON object'],
    ['an array body', [], 'Body must be a JSON object'],
    ['no post_id', { ...good(), post_id: undefined }, 'post_id must be a string of 1 to 200 characters'],
    ['an empty post_id', { ...good(), post_id: '' }, 'post_id must be a string of 1 to 200 characters'],
    ['a post_id over 200', { ...good(), post_id: 'x'.repeat(201) }, 'post_id must be a string of 1 to 200 characters'],
    ['a negative start', { ...good(), start: -1 }, 'start must be a whole number from 0'],
    ['a fractional start', { ...good(), start: 1.5 }, 'start must be a whole number from 0'],
    ['a text start', { ...good(), start: '6' }, 'start must be a whole number from 0'],
    ['an end that equals start', { ...good(), end: 6 }, 'end must be a whole number after start'],
    ['an end before start', { ...good(), end: 2 }, 'end must be a whole number after start'],
    ['a range over 1000', { ...good(), end: 1007 }, 'end must be a whole number after start'],
    ['no quote', { ...good(), quote: undefined }, 'quote must be a string of 1 to 1000 characters'],
    ['an empty quote', { ...good(), quote: '' }, 'quote must be a string of 1 to 1000 characters'],
    ['a quote over 1000', { ...good(), end: 1006, quote: 'q'.repeat(1001) }, 'quote must be a string of 1 to 1000 characters'],
    ['an unknown kind', { ...good(), kind: 'purple' }, 'kind must be one of hebrew, voice, shorter, clearer, note'],
    ['no kind', { ...good(), kind: undefined }, 'kind must be one of'],
    ['a note that is not text', { ...good(), note: 5 }, 'note must be a string of at most 1000 characters'],
    ['a note over 1000', { ...good(), note: 'n'.repeat(1001) }, 'note must be a string of at most 1000 characters'],
    ['a note mark with no note', { ...good(), kind: 'note' }, 'A note mark needs a note.'],
    ['a note mark with a blank note', { ...good(), kind: 'note', note: '   ' }, 'A note mark needs a note.'],
    ['a quote that looks sealed', { ...good(), quote: `xenc1:1:${'A'.repeat(22)}:${'B'.repeat(38)}` }, 'This text cannot be saved'],
    ['a note that looks sealed', { ...good(), note: `xenc1:1:${'A'.repeat(22)}:${'B'.repeat(38)}` }, 'This text cannot be saved']
  ])('POST refuses %s', async (_name, data, message) => {
    const res = await post(data)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain(message)
    expect(await count()).toBe(0)
  })

  it('a quote of exactly 1000 characters is accepted', async () => {
    const text = 'א'.repeat(1000)
    await db.pg.query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'long', text, images: [], embeddedTweet: null }])])
    expect(await made({ post_id: 'long', start: 0, end: 1000, quote: text, kind: 'hebrew' })).toMatchObject({ start: 0, end: 1000 })
  })

  it.each([
    ['nothing to change', {}, 'Send kind, note, or start, end and quote.'],
    ['an unknown kind', { kind: 'purple' }, 'kind must be one of'],
    ['a note over 1000', { note: 'n'.repeat(1001) }, 'note must be a string'],
    ['a range with no quote', { start: 0, end: 3 }, 'Send start, end and quote together.'],
    ['a range with a bad start', { start: -2, end: 3, quote: 'bra' }, 'start must be a whole number from 0'],
    ['a note that looks sealed', { note: `xenc1:1:${'A'.repeat(22)}:${'B'.repeat(38)}` }, 'This text cannot be saved']
  ])('PATCH refuses %s', async (_name, data, message) => {
    const one = await made(body('p1', 'brave', { note: 'keep' }))
    const res = await patch(one.id, data)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain(message)
    expect((await rows())[0]).toMatchObject({ note: 'keep', kind: 'hebrew' })
  })

  it('PATCH checks the note rule on the row as it will be after the change', async () => {
    const one = await made(body('p1', 'brave'))
    const noNote = await patch(one.id, { kind: 'note' }) // the mark has no note
    expect(noNote.status).toBe(400)
    expect((await noNote.json()).error).toBe('A note mark needs a note.')
    expect((await patch(one.id, { kind: 'note', note: 'now it has one' })).status).toBe(200)
    const clearing = await patch(one.id, { note: '' }) // a note mark may not lose its note
    expect(clearing.status).toBe(400)
    expect((await patch(one.id, { kind: 'hebrew', note: '' })).status).toBe(200)
  })

  it.each([
    ['no ids', {}],
    ['an empty list', { ids: [] }],
    ['ids that are not a list', { ids: NIL }],
    ['an id that is not a uuid', { ids: ['nope'] }],
    ['more than 100 ids', { ids: Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) }]
  ])('resolve refuses %s', async (_name, data) => {
    const res = await call(`${marksPath()}/resolve`, { method: 'POST', body: data })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('ids must be a list of 1 to 100 mark ids')
  })
})

describe('404 and 409', () => {
  it('an unknown draft, a draft that is not a uuid, another user\'s draft and a post that is not in the draft are 404', async () => {
    expect((await list({ id: NIL })).status).toBe(404)
    expect((await list({ id: 'nope' })).status).toBe(404)
    expect((await post(body('p1', 'brave'), { id: NIL })).status).toBe(404)
    expect((await patch(NIL, { kind: 'voice' }, { id: NIL })).status).toBe(404)
    expect((await resolve([NIL], { id: NIL })).status).toBe(404)
    const stranger = await db.insertUser({ github_id: 77, login: 'stranger' })
    const theirs = await db.insertDraft(stranger.id, { title: 'Theirs', posts: POSTS() })
    for (const res of [await list({ id: theirs.id }), await post(body('p1', 'brave'), { id: theirs.id }), await patch(NIL, { kind: 'voice' }, { id: theirs.id }), await resolve([NIL], { id: theirs.id })]) {
      expect(res.status).toBe(404)
      expect((await res.json()).error).toBe('Draft not found')
    }
    const nowhere = await post({ ...body('p1', 'brave'), post_id: 'p9' })
    expect(nowhere.status).toBe(404)
    expect((await nowhere.json()).error).toBe('Post not found in this draft')
    expect(await count()).toBe(0)
  })

  it('PATCH of a mark that is gone (or not a uuid, or another draft\'s) is 404 "This mark was already cleared."', async () => {
    const other = await db.insertDraft(carol.id, { title: 'Other', posts: POSTS() })
    const there = await made(body('p1', 'brave'), { id: other.id })
    for (const markId of [NIL, 'nope', there.id]) {
      const res = await patch(markId, { kind: 'voice' })
      expect(res.status).toBe(404)
      expect((await res.json()).error).toBe('This mark was already cleared.')
    }
  })

  it('PATCH with a range for a mark whose post was removed is 404 Post not found', async () => {
    const one = await made(body('p2', 'מילה'))
    await db.pg.query("update drafts set posts = jsonb_build_array(posts->0) where id = $1", [draft.id])
    expect((await patch(one.id, { kind: 'voice' })).status).toBe(200) // no range: the post is not needed
    const res = await patch(one.id, { start: 0, end: 4, quote: 'מילה' })
    expect(res.status).toBe(404)
  })

  it('a locked draft is 409 locked, for every route but resolve', async () => {
    const one = await made(body('p1', 'brave'))
    await db.pg.query('update drafts set locked = true where id = $1', [draft.id])
    const message = 'This draft is locked. Marks work only on drafts that are not locked.'
    for (const res of [await list(), await post(body('p1', 'again')), await patch(one.id, { kind: 'voice' })]) {
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: message, code: 'locked' })
    }
    expect((await resolve([one.id])).status).toBe(200)
  })

  it('a published draft: POST and PATCH are 409, GET and resolve work', async () => {
    const one = await made(body('p1', 'brave'))
    await db.pg.query('update drafts set is_published = true, published_at = now() where id = $1', [draft.id])
    for (const res of [await post(body('p1', 'again')), await patch(one.id, { kind: 'voice' })]) {
      expect(res.status).toBe(409)
      expect((await res.json()).error).toBe('This draft is published. Duplicate it to edit.')
    }
    expect((await (await list()).json()).marks).toHaveLength(1)
    expect(await (await resolve([one.id])).json()).toEqual({ cleared: [one.id], not_found: [], open: 0 })
  })

  it('a quote that is not in the post any more is 409 stale_text, for POST and for a PATCH with a range', async () => {
    const one = await made(body('p1', 'brave'))
    const stale = { start: 0, end: 7, quote: 'missing' }
    for (const res of [await post({ post_id: 'p1', kind: 'hebrew', ...stale }), await patch(one.id, stale)]) {
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'The post text changed. Save, then mark again.', code: 'stale_text' })
    }
    expect(await count()).toBe(1)
    expect((await rows())[0]).toMatchObject({ quote: 'brave', start_at: 6 })
  })

  it('the 101st mark is 409 too_many, and a mark of a full draft can still be changed', async () => {
    const text = 'x'.repeat(130)
    await db.pg.query('update drafts set posts = $2::jsonb where id = $1', [draft.id, JSON.stringify([{ id: 'p1', text, images: [], embeddedTweet: null }])])
    await db.pg.query(
      `insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote)
       select $1, $2, 'p1', 'hebrew', n, n + 1, 'x' from generate_series(0, 98) n`,
      [draft.id, carol.id]
    )
    const last = await made({ post_id: 'p1', start: 99, end: 100, quote: 'x', kind: 'hebrew' })
    expect(await count()).toBe(100)
    const over = await post({ post_id: 'p1', start: 100, end: 101, quote: 'x', kind: 'hebrew' })
    expect(over.status).toBe(409)
    expect(await over.json()).toEqual({ error: 'This draft has 100 marks. Clear some first.', code: 'too_many' })
    expect(await count()).toBe(100)
    expect((await patch(last.id, { note: 'still editable' })).status).toBe(200)
    expect((await resolve([last.id])).status).toBe(200)
    expect((await post({ post_id: 'p1', start: 100, end: 101, quote: 'x', kind: 'hebrew' })).status).toBe(201)
  })
})

describe('flag off (I5)', () => {
  it('is 403 marks_off for GET, POST and PATCH, and resolve still works', async () => {
    const one = await made(body('p1', 'brave'))
    await setFlag('all', 'off')
    const answer = { error: 'Marks are not turned on for this account.', code: 'marks_off' }
    for (const res of [await list(), await post(body('p1', 'again')), await patch(one.id, { kind: 'voice' })]) {
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual(answer)
    }
    expect(await count()).toBe(1)
    expect(await (await resolve([one.id])).json()).toEqual({ cleared: [one.id], not_found: [], open: 0 })
  })

  it('follows the audience: admin-only is off for this account, none is off, all and on is on', async () => {
    await setFlag('admin', 'on')
    expect((await list()).status).toBe(403)
    await setFlag('none', 'on')
    expect((await list()).status).toBe(403)
    await db.pg.query("delete from feature_flags where name = 'marks'") // no row: audience admin, off
    expect((await list()).status).toBe(403)
    await setFlag('all', 'on')
    expect((await list()).status).toBe(200)
  })

  it('the flag answer comes after the 404: another user\'s draft is a 404 even when the flag is off', async () => {
    await setFlag('all', 'off')
    const stranger = await db.insertUser({ github_id: 78, login: 'stranger2' })
    const theirs = await db.insertDraft(stranger.id, { title: 'Theirs', posts: POSTS() })
    expect((await list({ id: theirs.id })).status).toBe(404)
  })
})

describe('resolve', () => {
  it('clears what it finds, lists what it did not, counts what is left, and is idempotent', async () => {
    const a = await made(body('p1', 'brave'))
    const b = await made(body('p1', 'again'))
    const c = await made(body('p2', 'שלום'))
    const first = await (await resolve([a.id, NIL, a.id, b.id.toUpperCase()])).json()
    expect(first).toEqual({ cleared: [a.id, b.id], not_found: [NIL], open: 1 })
    expect(await (await resolve([a.id, c.id])).json()).toEqual({ cleared: [c.id], not_found: [a.id], open: 0 })
    expect(await (await resolve([a.id])).json()).toEqual({ cleared: [], not_found: [a.id], open: 0 })
  })

  it('never clears another draft\'s marks, even with their id', async () => {
    const other = await db.insertDraft(carol.id, { title: 'Other', posts: POSTS() })
    const theirs = await made(body('p1', 'brave'), { id: other.id })
    expect(await (await resolve([theirs.id])).json()).toEqual({ cleared: [], not_found: [theirs.id], open: 0 })
    expect(await count()).toBe(1)
  })

  it('is one statement for the owner check, the delete and the count', async () => {
    const one = await made(body('p1', 'brave'))
    const seen = recordStatements()
    expect((await resolve([one.id])).status).toBe(200)
    const own = seen.filter(({ text }) => /draft_marks|from drafts/.test(text))
    expect(own).toHaveLength(1)
    expect(seen.map(({ text }) => text)).not.toContain('BEGIN')
  })
})

describe('the ETag and the 304 answer', () => {
  const tagOf = async () => (await list()).headers.get('etag')

  it('has the version and a hash of the marks; If-None-Match with it is 304 with no body', async () => {
    await made(body('p1', 'brave'))
    const res = await list()
    const tag = res.headers.get('etag')
    expect(tag).toMatch(/^"1\.[0-9a-f]{16}"$/)
    const same = await list({ headers: { 'if-none-match': tag } })
    expect(same.status).toBe(304)
    expect(same.headers.get('etag')).toBe(tag)
    expect(await same.text()).toBe('')
    expect((await list({ headers: { 'if-none-match': '"1.0000000000000000"' } })).status).toBe(200)
  })

  it('is the same tag for the same marks, and new after a mark is added, changed or cleared', async () => {
    const empty = await tagOf()
    expect(await tagOf()).toBe(empty)
    const one = await made(body('p1', 'brave'))
    const withOne = await tagOf()
    expect(withOne).not.toBe(empty)
    await db.pg.query("update draft_marks set updated_at = updated_at + interval '1 second' where id = $1", [one.id])
    const touched = await tagOf()
    expect(touched).not.toBe(withOne)
    await resolve([one.id])
    expect(await tagOf()).toBe(empty)
  })

  it('is new after a draft edit, because the status of a mark depends on the text', async () => {
    await made(body('p1', 'brave'))
    const before = await tagOf()
    expect((await call(`/drafts/${draft.id}/posts/p1`, { method: 'PATCH', body: { text: 'Hello bold new world, hello again' } })).status).toBe(200)
    const res = await list({ headers: { 'if-none-match': before } })
    expect(res.status).toBe(200)
    expect(res.headers.get('etag')).toMatch(/^"2\./)
    expect((await res.json()).marks[0].status).toBe('stale')
  })

  it('a locked draft or a flag that is off is never a 304', async () => {
    await made(body('p1', 'brave'))
    const tag = await tagOf()
    await db.pg.query('update drafts set locked = true where id = $1', [draft.id])
    const locked = await list({ headers: { 'if-none-match': tag } })
    expect(locked.status).toBe(409)
    expect((await locked.json()).code).toBe('locked')
    await db.pg.query('update drafts set locked = false where id = $1', [draft.id])
    await setFlag('all', 'off')
    expect((await list({ headers: { 'if-none-match': tag } })).status).toBe(403)
  })
})

describe('has_marks in GET /drafts/:id', () => {
  const get = (headers = {}) => call(`/drafts/${draft.id}`, { headers })

  it('is false with no marks and true with an open mark, beside the draft', async () => {
    const none = await (await get()).json()
    expect(none.has_marks).toBe(false)
    expect(none.draft.id).toBe(draft.id)
    const one = await made(body('p1', 'brave'))
    expect((await (await get()).json()).has_marks).toBe(true)
    await resolve([one.id])
    expect((await (await get()).json()).has_marks).toBe(false)
  })

  it('is false with the flag off, and the draft answer is not changed otherwise', async () => {
    await made(body('p1', 'brave'))
    await setFlag('all', 'off')
    const res = await (await get()).json()
    expect(res.has_marks).toBe(false)
    expect(Object.keys(res).sort()).toEqual(['draft', 'has_marks'])
    expect(res.draft.posts[0].text).toBe(TEXT_1)
  })

  it('is absent from the answer of a locked draft, and the 304 answer is unchanged', async () => {
    await made(body('p1', 'brave'))
    const unchanged = await get({ 'if-none-match': '"1"' })
    expect(unchanged.status).toBe(304)
    expect(unchanged.headers.get('etag')).toBe('"1"')
    expect(await unchanged.text()).toBe('')
    await db.pg.query('update drafts set locked = true where id = $1', [draft.id])
    expect(Object.keys(await (await get()).json())).toEqual(['draft'])
  })

  it('stays one draft statement, with has_marks null when the draft is unchanged', async () => {
    await made(body('p1', 'brave'))
    const seen = recordStatements()
    expect((await get({ 'if-none-match': '"1"' })).status).toBe(304)
    const check = seen.filter(({ text }) => /from drafts/.test(text))
    expect(seen).toHaveLength(2) // the session check and the draft check
    expect(check).toHaveLength(1)
    expect(check[0].rows[0]).toMatchObject({ unchanged: true, has_marks: null, posts: null })
    seen.length = 0
    expect((await get()).status).toBe(200)
    expect(seen.filter(({ text }) => /from drafts/.test(text))[0].rows[0]).toMatchObject({ has_marks: true })
    expect(seen).toHaveLength(2)
  })
})

describe('the order of the statements of a mark write (I4)', () => {
  it('POST locks the draft row (for update of d) before it counts the marks, both between BEGIN and COMMIT', async () => {
    const seen = recordStatements()
    await made(body('p1', 'brave'))
    const texts = seen.map(({ text }) => text)
    const begin = texts.indexOf('BEGIN')
    const lock = texts.findIndex((text) => /for update of d\b/.test(text))
    const counted = texts.findIndex((text) => /select count\(\*\)::int as mark_count from draft_marks/.test(text))
    const insert = texts.findIndex((text) => /insert into draft_marks/.test(text))
    const commit = texts.lastIndexOf('COMMIT')
    expect(begin).toBeGreaterThanOrEqual(0)
    expect([begin, lock, counted, insert, commit].every((at, i, all) => i === 0 || at > all[i - 1])).toBe(true)
    // The locking statement holds the draft row only: the flag is a scalar subquery, and the count is not part of it.
    expect(texts[lock]).toMatch(/select d\.id, d\.title, d\.posts, d\.locked, d\.is_published, \(select .* as marks_flag from drafts d where d\.id = \$1 and d\.user_id = \$2 for update of d/s)
    expect(texts[lock]).not.toMatch(/draft_marks|count\(/)
    expect(texts.filter((text) => /for update/.test(text))).toHaveLength(1)
    expect(seen[counted].rows).toEqual([{ mark_count: 0 }])
  })

  it('PATCH takes the same lock statement, then locks the mark row (so a resolve cannot clear it before the update), in one transaction', async () => {
    const one = await made(body('p1', 'brave'))
    const seen = recordStatements()
    expect((await patch(one.id, { kind: 'voice' })).status).toBe(200)
    const texts = seen.map(({ text }) => text)
    const at = (pattern) => texts.findIndex((text) => pattern.test(text))
    const order = [texts.indexOf('BEGIN'), at(/for update of d\b/), at(/from draft_marks where id = \$1 and draft_id = \$2 for update$/), at(/update draft_marks set/), texts.lastIndexOf('COMMIT')]
    expect(order.every((position, i) => position >= 0 && (i === 0 || position > order[i - 1]))).toBe(true)
  })
})

describe('a mark write and a lock at the same time (I4)', () => {
  // Each round starts the two requests with a wait before one of them (ms), so both orders of the two row locks come up.
  const ROUNDS = [{ lock: 0, mark: 0 }, { lock: 0, mark: 20 }, { lock: 0, mark: 60 }, { lock: 3, mark: 0 }, { lock: 8, mark: 0 }, { lock: 15, mark: 0 }, { lock: 30, mark: 0 }, { lock: 60, mark: 0 }]
  const wait = (ms) => new Promise((done) => setTimeout(done, ms))

  /** A lock request and a mark POST sent together, each after its own wait. */
  const round = async (i, waits) => {
    const target = await db.insertDraft(carol.id, { title: `Race ${i}`, posts: POSTS() })
    const upload = await lockUpload(target.id)
    const sendMark = async () => {
      await wait(waits.mark)
      return post(body('p1', 'brave'), { id: target.id })
    }
    const sendLock = async () => {
      await wait(waits.lock)
      return call(`/drafts/${target.id}/lock`, { method: 'POST', body: upload.body, headers: { 'if-match': `"${upload.rows.draft.version}"` } })
    }
    const [lockRes, markRes] = await Promise.all([sendLock(), sendMark()])
    return { target, markRes, lockRes }
  }

  it('a locked draft never holds a mark afterwards, whichever request wins', async () => {
    const statuses = new Set()
    for (const [i, waits] of ROUNDS.entries()) {
      const { target, markRes, lockRes } = await round(i, waits)
      expect(lockRes.status, `round ${i} lock`).toBe(200)
      const mark = await markRes.json()
      statuses.add(markRes.status)
      if (markRes.status === 409) expect(mark.code).toBe('locked')
      else expect(markRes.status).toBe(201)
      expect((await db.pg.query('select locked from drafts where id = $1', [target.id])).rows[0].locked).toBe(true)
      expect(await rows(target.id), `round ${i}`).toEqual([])
    }
    // Both orders came up: the mark first (201, then the lock deleted it) and the lock first (409 locked).
    expect([...statuses].sort()).toEqual([201, 409])
  })
})

describe('sealing on (I3)', () => {
  const MASTER = Buffer.alloc(32, 9).toString('base64') // fake, constant
  const CANARY = 'MARKSEAL-w7qpz'
  const NOTE = 'NOTESEAL-w7qpz'
  const HE = 'חותם-w7qpz'

  beforeEach(async () => {
    process.env.DRAFT_MASTER_KEY_1 = MASTER
    resetSealingGate()
    await db.pg.query('delete from data_key_masters')
  })
  afterEach(() => {
    delete process.env.DRAFT_MASTER_KEY_1
    resetSealingGate()
  })

  /** A draft whose stored title and post texts are sealed (made through the route), and its posts' text. */
  async function sealedDraft() {
    const res = await call('/drafts', { method: 'POST', body: { title: `${CANARY} title`, posts: [{ id: 'a', text: `${CANARY} one ${HE} two`, images: [], embeddedTweet: null }] } })
    expect(res.status).toBe(201)
    const id = (await res.json()).draft.id
    const stored = (await db.pg.query('select title, posts from drafts where id = $1', [id])).rows[0]
    expect(stored.title).toMatch(SEALED_RE)
    expect(stored.posts[0].text).toMatch(SEALED_RE)
    return id
  }

  /** The owner's user key, opened with the test master (the test plays the server's own key check). */
  async function userKeys() {
    const { rows: [row] } = await db.pg.query('select key_no, master_no, wrapped from user_data_keys where user_id = $1', [carol.id])
    const { masters } = await loadMasters()
    expect(masters.get(row.master_no)).toBeDefined()
    const data = new Uint8Array(Buffer.from(row.wrapped, 'base64url'))
    const raw = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: data.slice(0, 12), additionalData: new TextEncoder().encode(`udk1|${carol.id}|${row.key_no}|${row.master_no}`) },
      await crypto.subtle.importKey('raw', Buffer.from(MASTER, 'base64'), 'AES-GCM', false, ['decrypt']), data.slice(12)))
    return deriveKeys(raw, row.key_no)
  }

  it('POST and PATCH with a new range on a sealed draft answer 201 and 200 with the anchored offsets; the stored quote and note are sealed', async () => {
    const id = await sealedDraft()
    const text = `${CANARY} one ${HE} two`
    const seen = recordStatements()
    const res = await post({ post_id: 'a', start: 0, end: CANARY.length, quote: CANARY, kind: 'note', note: `${NOTE} ${HE}` }, { id })
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201)
    const one = (await res.json()).mark
    expect(one).toMatchObject({ quote: CANARY, note: `${NOTE} ${HE}`, start: 0, end: CANARY.length, status: 'ok', post_index: 1 })

    const stored = (await rows(id))[0]
    expect(stored.quote).toMatch(SEALED_RE)
    expect(stored.note).toMatch(SEALED_RE)
    const keys = await userKeys()
    const place = (field) => ({ userId: carol.id, draftId: id, postId: one.id, field })
    expect(await open(keys, place('markQuote'), stored.quote)).toBe(CANARY)
    expect(await open(keys, place('markNote'), stored.note)).toBe(`${NOTE} ${HE}`)

    // A range that points at other text is anchored to the quote, on a sealed draft too (not 409 stale_text, not 500).
    const start = text.indexOf(HE)
    const moved = await patch(one.id, { start: 0, end: HE.length, quote: HE }, { id })
    expect(moved.status, JSON.stringify(await moved.clone().json())).toBe(200)
    expect((await moved.json()).mark).toMatchObject({ quote: HE, start, end: start + HE.length, status: 'ok', note: `${NOTE} ${HE}` })
    const after = (await rows(id))[0]
    expect(after.quote).toMatch(SEALED_RE)
    expect(after.quote).not.toBe(stored.quote)
    expect(after.note).toBe(stored.note) // the note did not change, so it was neither re-sealed nor sent
    expect(await open(keys, place('markQuote'), after.quote)).toBe(HE)

    const kindOnly = await patch(one.id, { kind: 'voice' }, { id })
    expect(kindOnly.status).toBe(200)
    expect((await rows(id))[0].quote).toBe(after.quote)

    // I3: no statement carries the plain quote or note.
    const sent = JSON.stringify(seen.map(({ text: sql, params }) => [sql, params]))
    expect(sent).not.toContain('MARKSEAL')
    expect(sent).not.toContain('NOTESEAL')
    const get = await (await list({ id })).json()
    expect(get.marks[0]).toMatchObject({ quote: HE, note: `${NOTE} ${HE}`, kind: 'voice', status: 'ok' })
    expect(JSON.stringify(get)).not.toContain('xenc1:')
  })

  it('no plain copy of the quote or the note reaches any query parameter', async () => {
    const id = await sealedDraft()
    const params = []
    setQueryImpl(async (text, values = []) => {
      params.push(values)
      const result = await db.pg.query(text, values)
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
    })
    const one = await made({ post_id: 'a', start: 0, end: CANARY.length, quote: CANARY, kind: 'note', note: NOTE }, { id })
    await patch(one.id, { note: `${NOTE} changed`, start: 0, end: CANARY.length, quote: CANARY }, { id })
    await list({ id })
    const insertAndUpdate = JSON.stringify(params)
    expect(insertAndUpdate).not.toContain('MARKSEAL')
    expect(insertAndUpdate).not.toContain('NOTESEAL')
  })

  it('a sealed note moved to another mark does not open (the mark id is part of its place)', async () => {
    const id = await sealedDraft()
    const a = await made({ post_id: 'a', start: 0, end: CANARY.length, quote: CANARY, kind: 'note', note: 'first note' }, { id })
    const b = await made({ post_id: 'a', start: CANARY.length + 1, end: CANARY.length + 4, quote: 'one', kind: 'note', note: 'second note' }, { id })
    await db.pg.query(`update draft_marks set note = (select note from draft_marks where id = $1) where id = $2`, [a.id, b.id])
    const res = await list({ id })
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('xenc1:')
  })
})

/** Sends every statement to PGlite and keeps its text, parameters and rows, so a test can read their order. */
function recordStatements() {
  const seen = []
  setQueryImpl(async (text, params = []) => {
    const result = await db.pg.query(text, params)
    seen.push({ text, params, rows: result.rows })
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
  })
  return seen
}

afterEach(() => {
  setQueryImpl(async (text, params = []) => {
    const result = await db.pg.query(text, params)
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
  })
})
