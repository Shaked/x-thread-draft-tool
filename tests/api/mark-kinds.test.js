// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { SEALED_RE } from '../../server/data-crypto.js'
import { MARKER_SEEDS, TEXT_KIND_IDS } from '../../src/utils/markKinds.js'
import { db } from './helpers/lock-draft.js'
import { add, history, send, setKinds, useMarkersSetup } from './helpers/marker-kinds.js'
import { body, draft, list, made, patch, post, resolve } from './helpers/marks.js'

useMarkersSetup()

const SOURCE = { label: 'Needs a source', ask: 'Link the study this number comes from.', targets: ['text', 'post'] }

describe('markers', () => {
  it('are refused with the flag off, and cleared marks are then not kept', async () => {
    await setKinds('off')
    for (const res of [await send('/mark-kinds'), await add(SOURCE), await send('/mark-kinds/suggest', { method: 'POST' })]) {
      expect(res.status).toBe(403)
      expect(res.code).toBe('mark_kinds_off')
    }
    const mark = await made(body('p1', 'brave', { kind: 'note', note: 'add a link' }))
    expect((await resolve([mark.id])).status).toBe(200)
    expect(await history()).toEqual([])
  })

  it('keep no note of a mark cleared on a locked draft', async () => {
    const mark = await made(body('p1', 'brave', { kind: 'note', note: 'add a link' }))
    await db.pg.query('update drafts set locked = true where id = $1', [draft.id])
    expect((await resolve([mark.id])).status).toBe(200)
    expect(await history()).toEqual([])
  })

  it('keep how a cleared mark was closed and where it was, and no words of the post (#1170)', async () => {
    const at = async (word, extra) => made(body('p1', word, { kind: 'note', note: 'add a link', ...extra }))
    const closed = { resolved: await at('brave'), dismissed: await at('new'), cleanup: await at('world') }
    const unknown = await at('Hello')
    const diagram = await made({ post_id: 'p2', target: 'post', kind: 'diagram', options: { language: 'he', direction: 'rtl' } })
    for (const [as, mark] of Object.entries(closed)) expect((await resolve([`${mark.id}@${mark.revision}`], { as })).status).toBe(200)
    expect((await resolve([unknown.id, diagram.id], { as: 'resolved' })).status).toBe(200)
    // A repeated clear changes nothing: the first reason stays, and there is one row for each mark.
    expect((await (await resolve([closed.resolved.id], { as: 'dismissed' })).json()).not_found).toEqual([closed.resolved.id])
    const kept = Object.fromEntries((await history()).map((row) => [row.id, row]))
    expect(Object.keys(kept)).toHaveLength(5)
    for (const [as, mark] of Object.entries(closed)) {
      expect(kept[mark.id]).toMatchObject({ closed_as: as, post_id: 'p1', start_at: mark.start, end_at: mark.end, kind: 'note', target: 'text', options: null })
    }
    expect(kept[unknown.id].closed_as).toBeNull()
    expect(kept[diagram.id]).toMatchObject({ closed_as: null, post_id: 'p2', target: 'post', start_at: null, end_at: null, options: { language: 'he', direction: 'rtl' } })
    expect(JSON.stringify(kept)).not.toContain('brave')
    expect(JSON.stringify(kept)).not.toContain('"quote"')
  })

  it('refuse a reason that is not one of the three, and then clear nothing', async () => {
    const mark = await made(body('p1', 'brave', { kind: 'note', note: 'add a link' }))
    for (const as of ['done', '', null, 1]) expect((await resolve([mark.id], { as })).status).toBe(400)
    expect((await (await list()).json()).marks).toHaveLength(1)
    expect(await history()).toEqual([])
  })

  it('are added sealed, listed, changed and removed, each with its own checks', async () => {
    const { status, marker } = await add(SOURCE)
    expect(status).toBe(201)
    expect(marker).toMatchObject({ id: expect.stringMatching(/^custom:[0-9a-f-]{36}$/), ...SOURCE, from: null, removed: false })
    const [row] = (await db.pg.query('select * from custom_mark_kinds')).rows
    expect(row.body).toMatch(SEALED_RE)
    expect(row.body).not.toContain('source')
    expect((await add({ ...SOURCE, label: 'NEEDS A SOURCE' })).code).toBe('marker_exists')
    expect((await add({ label: '', ask: 'x' })).status).toBe(400)
    expect((await add({ label: 'x', ask: 'y', targets: ['nowhere'] })).status).toBe(400)
    expect((await add({ label: 'x', ask: 'y', from: 'nothing' })).status).toBe(400)
    const changed = await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { label: 'Source please', targets: ['post', 'text'] } })
    expect(changed.marker).toMatchObject({ id: marker.id, label: 'Source please', ask: SOURCE.ask, targets: ['text', 'post'] })
    const listed = await send('/mark-kinds')
    expect(listed.markers).toEqual([changed.marker])
    expect(listed.candidates.length).toBeGreaterThan(5)
    expect(listed.candidates[0]).not.toHaveProperty('question')
    expect((await send(`/mark-kinds/${marker.id}`, { method: 'DELETE' })).removed).toBe(marker.id)
    expect((await send(`/mark-kinds/${marker.id}`, { method: 'DELETE' })).status).toBe(404)
    expect((await send('/mark-kinds')).markers).toEqual([])
  })

  it('stop at 20, and are private to the user', async () => {
    for (let i = 0; i < 20; i++) expect((await add({ label: `Marker ${i}`, ask: 'Do it.' })).status).toBe(201)
    expect((await add({ label: 'One more', ask: 'Do it.' })).code).toBe('too_many')
    const stranger = await db.insertUser({ github_id: 79, login: 'stranger3' })
    const cookie = await db.cookieFor(stranger)
    const [first] = (await send('/mark-kinds')).markers
    expect((await send('/mark-kinds', { cookie })).markers).toEqual([])
    expect((await send(`/mark-kinds/${first.id}`, { method: 'PATCH', body: { label: 'Hacked' }, cookie })).status).toBe(404)
    expect((await send(`/mark-kinds/${first.id}`, { method: 'DELETE', cookie })).status).toBe(404)
    expect((await send('/mark-kinds')).markers[0].label).toBe('Marker 0')
    for (const slot of TEXT_KIND_IDS) {
      const override = await add({ slot, label: 'Replace ' + slot, ask: 'Find and remove repetition.' })
      expect(override).toMatchObject({ status: 201, marker: { slot, targets: ['text'], color: MARKER_SEEDS[slot] } })
    }
    const full = await send('/mark-kinds')
    expect(full.markers).toHaveLength(25)
    expect(full.limit).toBe(20)
    expect((await add({ label: 'Over the limit', ask: 'Do it.' })).code).toBe('too_many')
    expect((await send('/mark-kinds', { cookie })).markers).toEqual([])
  })
})

describe('marks that use a marker', () => {
  it('take it on its targets only, list it with its own words, and keep it once it is removed', async () => {
    const { marker } = await add({ ...SOURCE, targets: ['text'] })
    const mark = await made(body('p1', 'brave', { kind: marker.id }))
    expect(mark.kind).toBe(marker.id)
    const onPost = await post({ post_id: 'p1', target: 'post', kind: marker.id })
    expect(onPost.status).toBe(400)
    const kinds = async () => (await (await list()).json()).kinds
    expect((await kinds())[marker.id]).toEqual({ label: SOURCE.label, label_he: SOURCE.label, en: SOURCE.ask, he: SOURCE.ask, custom: true })
    await send(`/mark-kinds/${marker.id}`, { method: 'DELETE' })
    expect((await post(body('p1', 'world', { kind: marker.id }))).status).toBe(400)
    expect((await patch(mark.id, { note: 'still here' })).status).toBe(200)
    expect((await kinds())[marker.id].label).toBe(SOURCE.label)
    const stranger = await db.insertUser({ github_id: 80, login: 'stranger4' })
    const theirs = await add({ label: 'Theirs', ask: 'x' }, { cookie: await db.cookieFor(stranger) })
    expect((await post(body('p1', 'world', { kind: theirs.marker.id }))).status).toBe(400)
    expect((await patch(mark.id, { kind: theirs.marker.id })).status).toBe(400)
  })

  it('are not given a marker with the flag off, but stay readable, editable and clearable', async () => {
    const { marker } = await add(SOURCE)
    const mark = await made(body('p1', 'brave', { kind: marker.id }))
    await setKinds('off')
    for (const res of [await post(body('p1', 'world', { kind: marker.id })), await patch(mark.id, { kind: 'note', note: 'x' }).then(() => patch(mark.id, { kind: marker.id }))]) {
      expect(res.status).toBe(403)
      expect((await res.json()).code).toBe('mark_kinds_off')
    }
    expect((await patch(mark.id, { note: 'a newer study' })).status).toBe(200)
    expect((await (await list()).json()).kinds).toHaveProperty('note')
    expect((await resolve([mark.id])).status).toBe(200)
  })

  it('changes the ETag on edits, keeps the old instruction and rejects new marks with a stale version', async () => {
    const { marker } = await add(SOURCE)
    await made(body('p1', 'brave', { kind: marker.id }))
    const tag = (await list()).headers.get('etag')
    expect((await list({ headers: { 'if-none-match': tag } })).status).toBe(304)
    const changed = await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { ask: 'Link the paper.', color: '#3344ff' } })
    expect(changed.marker).toMatchObject({ id: marker.id, version: 2, color: '#3344ff' })
    expect(changed.marker.kind).not.toBe(marker.kind)
    const fresh = await list({ headers: { 'if-none-match': tag } })
    expect(fresh.status).toBe(200)
    expect((await fresh.json()).kinds[marker.kind].en).toBe(SOURCE.ask)
    expect((await post(body('p1', 'new', { kind: marker.kind }))).status).toBe(400)
    const newMark = await made(body('p1', 'new', { kind: changed.marker.kind }))
    expect(newMark.marker).toEqual(changed.marker)
    const both = await (await list()).json()
    expect(both.kinds[marker.kind]).toMatchObject({ en: SOURCE.ask, he: SOURCE.ask })
    expect(both.kinds[changed.marker.kind]).toMatchObject({ en: 'Link the paper.', he: 'Link the paper.' })
    expect(both.marks[0].marker).toMatchObject({ label: SOURCE.label, ask: SOURCE.ask, version: 1, removed: true, color: MARKER_SEEDS.custom })
    expect(both.marks[1].marker).toEqual(changed.marker)
    const changedBack = await patch(newMark.id, { kind: 'voice' })
    expect((await changedBack.json()).mark).not.toHaveProperty('marker')
    expect(fresh.headers.get('etag')).not.toBe(tag)
  })
})

describe('undoing a joined marker', () => {
  it('restores the original revision together and refuses stale, unrelated and duplicate restores', async () => {
    const { marker } = await add(SOURCE)
    const joined = body('p1', 'brave new world', { kind: marker.kind })
    const saved = await made({ ...joined, note: 'Keep this note.' })
    const changed = await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { color: '#521a95' } })
    const ranges = [{ start: 6, end: 11 }, { start: 16, end: 21 }]
    const restore = { request_id: crypto.randomUUID(), updated_at: saved.updated_at, ranges }
    const undo = (extra = {}, edit = {}) => patch(saved.id, { ...joined, restore_ranges: { ...restore, ...extra }, ...edit })
    expect((await undo({ ranges: [ranges[0], { start: 22, end: 27 }] })).status).toBe(400)
    expect((await undo({}, { kind: changed.marker.kind })).status).toBe(400)
    expect((await undo({ updated_at: 'stale' })).status).toBe(409)
    await setKinds('off')
    expect((await undo()).status).toBe(403)
    await setKinds('on')
    const answer = await undo()
    expect(answer.status).toBe(200)
    const { mark, restored_marks: others } = await answer.json()
    expect(mark).toMatchObject({ id: saved.id, quote: 'brave', note: saved.note, kind: marker.kind })
    expect(others).toMatchObject([{ quote: 'world', note: '', kind: marker.kind }])
    for (const one of [mark, ...others]) expect(one.marker).toMatchObject({ version: 1, removed: true, ask: SOURCE.ask })
    expect((await undo()).status).toBe(409)
    const again = await (await patch(saved.id, joined)).json()
    expect((await undo({ updated_at: again.mark.updated_at })).status).toBe(409)
    expect((await (await list()).json()).marks).toEqual([again.mark, ...others])
  })
})

describe('removing a word from a saved marker', () => {
  it('divides only the original words into two marks on the same revision, even after its colour changed', async () => {
    const { marker } = await add(SOURCE)
    const { kind } = marker
    const original = body('p1', 'brave new world', { kind, note: 'Keep this note.' })
    const saved = await made(original)
    const changed = await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { color: '#521a95' } })
    const remove = { ...original, split_word: { start: 12, end: 15 } }
    await setKinds('off')
    expect((await patch(saved.id, remove)).status).toBe(403)
    await setKinds('on')
    expect((await post(body('p1', 'world', { kind }))).status).toBe(400)
    expect((await patch(saved.id, { ...remove, kind: changed.marker.kind })).status).toBe(400)
    expect((await patch(saved.id, { ...remove, split_word: { start: 12, end: 14 } })).status).toBe(400)
    expect((await patch(saved.id, { ...remove, ...body('p1', 'Hello brave new world', { kind }) })).status).toBe(409)
    for (const expanded of [body('p1', 'new world'), body('p1', 'llo brave new world'), { start: 0, end: 21, quote: 'Changed' }]) {
      const response = await patch(saved.id, { ...remove, split_word: { ...remove.split_word, expanded } })
      expect(response.status).toBe(400)
    }
    expect((await (await list()).json()).marks.map(m => m.quote)).toEqual([original.quote])
    const result = await patch(saved.id, remove)
    expect(result.status).toBe(200)
    const { mark, split_mark: right } = await result.json()
    expect(mark).toMatchObject({ id: saved.id, quote: 'brave', start: 6, end: 11 })
    expect(right).toMatchObject({ quote: 'world', start: 16, end: 21 })
    expect(right.id).not.toBe(saved.id)
    for (const piece of [mark, right]) {
      expect(piece).toMatchObject({ kind, note: original.note, marker: { version: 1, removed: true, ask: SOURCE.ask, color: marker.color } })
    }
    expect((await patch(saved.id, remove)).status).toBe(409)
    expect((await (await list()).json()).marks).toEqual([mark, right])
  })
})

describe('replacing and restoring text markers', () => {
  it('rejects invalid slots, colors, targets and duplicate names without reserving anything', async () => {
    const input = { label: 'Cut repetition', ask: 'Remove repeated ideas. Keep examples and numbers.' }
    for (const extra of [{ slot: 'remove' }, { color: 'gold' }, { color: '#90fa' }, { color: '#ff0000ff' }, { request_id: 'old' }, { slot: 'shorter', targets: ['text', 'post'] }]) {
      expect((await add({ ...input, ...extra })).status).toBe(400)
    }
    expect((await add({ ...input, label: 'make it SHORTER' })).code).toBe('marker_exists')
    const { marker } = await add({ ...input, slot: 'shorter', label: 'Make it shorter' })
    expect(marker.color).toBe(MARKER_SEEDS.shorter)
    expect((await add({ ...input, slot: 'shorter' })).code).toBe('slot_taken')
    for (const fields of [{ slot: 'hebrew', label: 'Hebrew' }, { targets: ['post'] }, { color: 'bad' }]) {
      expect((await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: fields })).status).toBe(400)
    }
    const other = await add({ ...input, color: MARKER_SEEDS.shorter })
    expect(other.marker.color).toBe(marker.color)
    expect((await send('/mark-kinds')).markers).toEqual([marker, other.marker])
  })

  it('keeps plain notes available, including after replacing My note', async () => {
    const original = await made(body('p1', 'brave', { kind: 'note', note: 'שמור את הפתיחה' }))
    const { marker } = await add({ slot: 'note', color: '#987AFC', label: 'Keep names', ask: 'Keep proper names in their original script.' })
    expect(marker.color).toBe('#987afc')
    const override = await made(body('p1', 'new', { kind: marker.kind }))
    expect(override.marker).toEqual(marker)
    const written = await made(body('p1', 'world', { kind: 'note', note: 'A free note.' }))
    expect(written).not.toHaveProperty('marker')
    expect((await send(`/mark-kinds/${marker.id}`, { method: 'DELETE' })).status).toBe(200)
    const { marks, kinds } = await (await list()).json()
    expect(marks.map((one) => one.id)).toEqual([original.id, override.id, written.id])
    expect(marks[1].marker).toMatchObject({ ask: marker.ask, slot: 'note', removed: true, color: marker.color })
    expect(kinds.note.en).toContain("user's note")
    expect(kinds[marker.kind].en).toBe(marker.ask)
  })

  it('replays an identical creation only for its account, even after other writes', async () => {
    const request_id = crypto.randomUUID()
    const created = await add({ ...SOURCE, request_id, color: '#AA9922' })
    const again = await add({ ...SOURCE, request_id, color: '#aa9922' })
    expect(again).toEqual(created)
    expect((await send('/mark-kinds')).markers).toEqual([created.marker])
    expect((await add({ ...SOURCE, request_id, ask: 'Changed.' })).code).toBe('request_conflict')
    const stranger = await db.insertUser({ github_id: 81, login: 'stranger5' })
    const copy = await add({ ...SOURCE, request_id }, { cookie: await db.cookieFor(stranger) })
    expect(copy.status).toBe(201)
    expect(copy.marker.id).not.toBe(created.marker.id)
    const edited = await send(`/mark-kinds/${created.marker.id}`, { method: 'PATCH', body: { version: 1, ask: 'Changed.' } })
    expect(edited.marker.version).toBe(2)
    expect((await send(`/mark-kinds/${created.marker.id}`, { method: 'PATCH', body: { version: 1, ask: 'Changed.' } })).marker).toEqual(edited.marker)
    expect((await send(`/mark-kinds/${created.marker.id}`, { method: 'PATCH', body: { version: 1, ask: 'Failed.' } })).code).toBe('request_conflict')
    expect((await send(`/mark-kinds/${created.marker.id}`, { method: 'DELETE' })).status).toBe(200)
    expect((await add({ ...SOURCE, request_id, color: '#aa9922' })).code).toBe('request_conflict')
    expect((await send('/mark-kinds')).markers).toEqual([])
  })
})
