// @vitest-environment node
// docs/plans/mark-kinds.md (#1148): markers of one's own, marks that use them, the kept history of cleared marks and Suggest markers,
// through the real routes and SQL (PGlite), with sealing on. Jev is a stand-in for fetch: no test calls the network.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { SEALED_RE } from '../../server/data-crypto.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { call, db } from './helpers/lock-draft.js'
import { body, draft, list, made, patch, post, resolve, useMarksSetup } from './helpers/marks.js'

useMarksSetup()

const setKinds = (value) =>
  db.pg.query("insert into feature_flags (name, audience, value) values ('mark_kinds', 'all', $1) on conflict (name) do update set audience = 'all', value = excluded.value", [value])
const send = async (path, options) => {
  const res = await call(path, options)
  return { status: res.status, ...(await res.json()) }
}
const add = (marker, options) => send('/mark-kinds', { method: 'POST', body: marker, ...options })
const SOURCE = { label: 'Needs a source', ask: 'Link the study this number comes from.', targets: ['text', 'post'] }
const history = async () => (await db.pg.query('select * from mark_history order by created_at, id')).rows

beforeEach(async () => {
  process.env.DRAFT_MASTER_KEY_1 = Buffer.alloc(32, 7).toString('base64')
  resetSealingGate()
  await setKinds('on')
})
afterEach(async () => {
  delete process.env.DRAFT_MASTER_KEY_1
  delete process.env.TYPESAFE_API_KEY
  resetSealingGate()
  vi.unstubAllGlobals()
  await db.pg.query('delete from judge_calls')
})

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

  it('change the ETag of the marks when their label or ask changes', async () => {
    const { marker } = await add(SOURCE)
    await made(body('p1', 'brave', { kind: marker.id }))
    const tag = (await list()).headers.get('etag')
    expect((await list({ headers: { 'if-none-match': tag } })).status).toBe(304)
    await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { ask: 'Link the paper.' } })
    const fresh = await list({ headers: { 'if-none-match': tag } })
    expect(fresh.status).toBe(200)
    expect((await fresh.json()).kinds[marker.id].en).toBe('Link the paper.')
    expect(fresh.headers.get('etag')).not.toBe(tag)
  })
})

describe('Suggest markers', () => {
  // The stand-in answers yes when the note (the state) holds the candidate's key in brackets, such as [source].
  const KEYS = { source: 'source, a link', example: 'add an example', facts: 'true, correct', cut: 'delete, drop', hook: 'stronger hook' }
  let asked
  const jev = vi.fn(async (url, init) => {
    const sent = JSON.parse(init.body)
    asked.push(sent)
    const answers = Object.fromEntries(Object.entries(sent.questions).map(([name, { instructions }]) => {
      const post = instructions.match(/Judge only (post_\d+_\d+)/)[1]
      const key = Object.keys(KEYS).find((one) => instructions.includes(KEYS[one]))
      return [name, { type: 'noul', noul: key && sent.state[post].text.includes(`[${key}]`) ? 0.9 : 0.1 }]
    }))
    return Response.json({ model: sent.model, answers, usage: { input_tokens: 1, output_tokens: 1 } })
  })
  beforeEach(() => {
    asked = []
    process.env.TYPESAFE_API_KEY = 'fake-key-for-tests'
    vi.stubGlobal('fetch', jev)
  })

  it('reads the kept notes of cleared marks and of open ones, counts the kinds and suggests what two notes ask for', async () => {
    const notes = ['where is this from? [source]', 'לינק למחקר [source]', 'add an example here [example]', 'is this right? [facts]']
    const marks = []
    for (const note of notes) marks.push(await made(body('p1', 'brave', { kind: 'note', note })))
    marks.push(await made(body('p1', 'world', { kind: 'shorter' })))
    expect((await resolve(marks.slice(0, 3).map((mark) => mark.id))).status).toBe(200)
    const kept = await history()
    expect(kept).toHaveLength(3)
    for (const row of kept) expect(row.note).toMatch(SEALED_RE)
    const answer = await send('/mark-kinds/suggest', { method: 'POST' })
    expect(answer).toMatchObject({ status: 200, marks: 5, scanned: 4, unmatched: 0 })
    expect(answer.kinds_used).toEqual([{ kind: 'note', label: 'My note', count: 4 }, { kind: 'shorter', label: 'Make it shorter', count: 1 }])
    expect(answer.suggestions).toEqual([{ key: 'source', label: 'Add a source', ask: expect.any(String), targets: ['text'], matches: 2, examples: expect.arrayContaining(notes.slice(0, 2)) }])
    expect(JSON.stringify(asked.map((one) => one.state))).toContain('לינק למחקר')
    expect((await db.pg.query('select count(*)::int as n from judge_calls')).rows[0].n).toBeGreaterThan(0)
  })

  it('still reads older notes when the newest 500 cleared marks have none', async () => {
    const marks = []
    for (const note of ['where is this from? [source]', 'link the study [source]']) marks.push(await made(body('p1', 'brave', { kind: 'note', note })))
    expect((await resolve(marks.map((mark) => mark.id))).status).toBe(200)
    const [kept] = await history()
    await db.pg.query(
      `insert into mark_history (id, user_id, draft_id, kind, target, note, created_at, resolved_at)
        select gen_random_uuid(), $1, $2, 'shorter', 'text', '', now(), now() + interval '1 hour' from generate_series(1, 500)`,
      [kept.user_id, kept.draft_id]
    )
    const answer = await send('/mark-kinds/suggest', { method: 'POST' })
    expect(answer).toMatchObject({ status: 200, marks: 500, scanned: 2, unmatched: 0 })
    expect(answer.kinds_used).toEqual([{ kind: 'shorter', label: 'Make it shorter', count: 500 }])
    expect(answer.suggestions.map((one) => one.key)).toEqual(['source'])
  })

  it('stops suggesting a candidate once it is a marker, and needs no judge when there is no note', async () => {
    expect(await send('/mark-kinds/suggest', { method: 'POST' })).toMatchObject({ status: 200, scanned: 0, suggestions: [] })
    expect(asked).toEqual([])
    for (const note of ['a link? [source]', 'source [source]']) await made(body('p1', 'brave', { kind: 'note', note }))
    await add({ label: 'Add a source', ask: 'Link it.', from: 'source' })
    const answer = await send('/mark-kinds/suggest', { method: 'POST' })
    expect(answer.suggestions).toEqual([])
    expect(asked.flatMap((one) => Object.values(one.questions)).some(({ instructions }) => instructions.includes(KEYS.source))).toBe(false)
    delete process.env.TYPESAFE_API_KEY
    expect((await send('/mark-kinds/suggest', { method: 'POST' })).code).toBe('judge_off')
  })
})
