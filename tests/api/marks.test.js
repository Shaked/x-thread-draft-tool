// @vitest-environment node
// docs/plans/draft-marks.md Task 2: the marks routes (section 5): what they answer, the anchoring they use, their errors and the flag.
// The resolve, ETag, lock and sealing tests are in marks-storage.test.js.
// Real route(), real SQL (PGlite). The setup is helpers/marks.js on the lock-draft one (helpers/lock-draft.js): the owner has a user key, so a draft can be locked.
import { describe, expect, it, vi } from 'vitest'

// The editor's offline copy (IndexedDB): the lock helper forgets it after a lock. An image from a link: never used here.
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { call, carol, db } from './helpers/lock-draft.js'
import {
  NIL, POSTS, TEXT_1, TEXT_2, body, count, draft, draftRow, list, made, marksPath, patch, post, resolve, revisionCount, rows, setFlag, useMarksSetup
} from './helpers/marks.js'

useMarksSetup()

describe('POST, GET, PATCH and resolve', () => {
  it('creates a mark (201), lists it, changes it and clears it', async () => {
    const one = await made(body('p1', 'brave', { note: 'why brave?' }))
    expect(one).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      post_id: 'p1',
      post_index: 1,
      target: 'text',
      kind: 'hebrew',
      quote: 'brave',
      note: 'why brave?',
      start: 6,
      end: 11,
      options: null,
      status: 'ok',
      created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      revision: expect.stringMatching(/^[0-9a-f]{8}$/),
      updated_at: expect.stringMatching(/Z$/)
    })

    const response = await list()
    const got = await response.json()
    expect(got).toEqual({
      draft_id: draft.id,
      version: 1,
      marks_etag: response.headers.get('etag'),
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

  it('rolls back the entire undo when only one of two restored marks would fit, then accepts the same retry', async () => {
    const joined = body('p1', 'brave new world')
    const saved = await made(joined)
    const filler = await db.pg.query(
      `insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote)
       select $1, $2, 'p1', 'hebrew', 0, 5, 'Hello' from generate_series(1, 98) returning id`,
      [draft.id, carol.id]
    )
    const ranges = [{ start: 6, end: 11 }, { start: 12, end: 15 }, { start: 16, end: 21 }]
    const restore_ranges = { ranges, request_id: crypto.randomUUID(), updated_at: saved.updated_at }
    const undo = () => patch(saved.id, { ...joined, restore_ranges })
    const result = await undo()
    expect(result.status).toBe(409)
    expect((await result.json()).code).toBe('too_many')
    expect(await count()).toBe(99)
    expect((await (await list()).json()).marks.find(mark => mark.id === saved.id)).toEqual(saved)
    await resolve([filler.rows[0].id])
    const retry = await undo()
    expect(retry.status).toBe(200)
    const { mark, restored_marks: others } = await retry.json()
    expect([mark, ...others].map(part => part.quote)).toEqual(['brave', 'new', 'world'])
    expect(await count()).toBe(100)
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
