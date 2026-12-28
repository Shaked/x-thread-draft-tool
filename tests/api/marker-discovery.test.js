// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inflateRawSync } from 'node:zlib'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { SEALED_RE } from '../../server/data-crypto.js'
import { carol, db } from './helpers/lock-draft.js'
import { add, history, send, useMarkersSetup } from './helpers/marker-kinds.js'
import { body, draft, made, patch, POSTS, resolve } from './helpers/marks.js'

useMarkersSetup()

const scan = (cursor, options) => send('/mark-kinds/suggest', { method: 'POST', body: cursor ? { cursor } : undefined, ...options })
const note = (text, kind = 'note', options) => made(body('p1', 'brave', { kind, note: text }), options)
const used = (kind, label, count) => ({ kind, label, count, source: 'default' })
const topics = {
  source: /source|link|where is this from|לינק למחקר/i,
  opening: /opening sentence|first sentence|first line verbatim|משפט הפתיחה/i,
  lines: /line breaks|מעברי השורות/i,
  voice: /author's voice|voice|sound like me/i,
  repeats: /repetit|repeated ideas|duplicate ideas/i,
  screen: /make the clock visible|show the clock|לראות את השעון/i
}
const topic = (text) => Object.keys(topics).find((key) => topics[key].test(text)) ?? text

function answer(state, data) {
  if (data.proposal) {
    if (/feels off|unclear/i.test(data.proposal)) return 0.5
    if (state.active.some((one) => topic(one.ask) === topic(data.proposal))) return 0.1
    return 0.9
  }
  const list = Array.isArray(state) ? state : [state]
  return list.some((one) => topic(one.instruction) === topic(data.instruction)) ? 0.9 : 0.1
}

let asked
const jev = vi.fn(async (url, init) => {
  const sent = JSON.parse(init.body)
  asked.push(sent)
  const answers = Object.fromEntries(Object.entries(sent.questions).map(([name, { instructions }]) => {
    const post = instructions.match(/Judge only (post_\d+_\d+)/)[1]
    const state = JSON.parse(sent.state[post].text)
    const data = JSON.parse(instructions.split('What the rule wants: ')[1])
    return [name, { type: 'noul', noul: answer(state, data) }]
  }))
  return Response.json({ model: sent.model, answers, usage: { input_tokens: 1, output_tokens: 1 } })
})

beforeEach(() => {
  asked = []
  process.env.TYPESAFE_API_KEY = 'fake-key-for-tests'
  vi.stubGlobal('fetch', jev)
})

async function padding(count) {
  await db.pg.query(
    `insert into mark_history (id, user_id, draft_id, kind, target, note, created_at, resolved_at)
      select gen_random_uuid(), $1, $2, 'note', 'text', 'Keep item ' || n, now(), now() from generate_series(1, $3::int) n`,
    [carol.id, draft.id, count]
  )
}

async function finish(first) {
  let page = first
  for (let i = 0; i < 40 && page.partial; i++) {
    expect(page.cursor).toEqual(expect.any(String))
    const next = await scan(page.cursor)
    expect(next.status).toBe(200)
    expect(next.scanned).toBeGreaterThanOrEqual(page.scanned)
    expect(next.total).toBe(page.total)
    page = next
  }
  expect(page).toMatchObject({ partial: false, cursor: null, scanned: first.total })
  return page
}

describe('Suggest markers', () => {
  it('reads the kept notes of cleared marks and of open ones, counts the kinds and suggests what two notes ask for', async () => {
    const notes = ['Where is this from?', 'לינק למחקר', 'Add an example here.', 'Is this right?']
    const marks = []
    for (const text of notes) marks.push(await note(text))
    marks.push(await made(body('p1', 'world', { kind: 'shorter' })))
    expect((await resolve(marks.slice(0, 3).map((mark) => mark.id))).status).toBe(200)
    const kept = await history()
    expect(kept).toHaveLength(3)
    for (const row of kept) expect(row.note).toMatch(SEALED_RE)
    const result = await scan()
    expect(result).toMatchObject({ status: 200, marks: 5, scanned: 4, total: 4, unmatched: 0, partial: false, cursor: null })
    expect(result.kinds_used).toEqual([used('note', 'My note', 4), used('shorter', 'Make it shorter', 1)])
    expect(result.suggestions).toEqual([{ key: expect.stringMatching(/^note:[a-f0-9]{24}$/), label: 'Add a source', ask: 'Where is this from', targets: ['text'], matches: 2, examples: expect.arrayContaining(notes.slice(0, 2)) }])
    expect(JSON.stringify(asked)).toContain('לינק למחקר')
    expect((await db.pg.query('select count(*)::int as n from judge_calls')).rows[0].n).toBeGreaterThan(0)
  })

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

  it('does not scan without notes and compares meaning even when a marker name or suggestion key changes', async () => {
    await note('   ', 'shorter')
    expect(await scan()).toMatchObject({ status: 200, marks: 1, scanned: 0, partial: false, suggestions: [] })
    expect(asked).toEqual([])
    await note('Add a link.')
    await note('Where is this from?')
    const { marker } = await add({ label: 'Add a source', ask: 'Link it.', from: 'source' })
    expect((await scan()).suggestions).toEqual([])
    await send(`/mark-kinds/${marker.id}`, { method: 'PATCH', body: { label: 'Another task', ask: 'Underline names.' } })
    expect((await scan()).suggestions).toEqual([expect.objectContaining({ label: 'Add a source', ask: 'Add a link', matches: 2 })])
    delete process.env.TYPESAFE_API_KEY
    expect((await scan()).code).toBe('judge_off')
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

  it('keeps shared objects and abbreviations in the instruction a writer repeats', async () => {
    for (const text of ['Keep the names and dates unchanged.', 'Use U.S. English.']) {
      await note(text)
      await note(text)
    }
    expect((await scan()).suggestions).toMatchObject([
      { ask: 'Keep the names and dates unchanged', matches: 2 },
      { ask: 'Use U.S. English', matches: 2 }
    ])
  })

  it('finds a repeated request beyond the first comparison blocks within the existing daily allowance', async () => {
    await note('Show the clock.')
    await padding(520)
    await note('Make the clock visible.')
    const page = await finish(await scan())
    expect(page).toMatchObject({ scanned: 522, suggestions: [{ matches: 2, examples: ['Show the clock.', 'Make the clock visible.'] }] })
  })

  it('uses a familiar label only after Jev confirms the two notes have equivalent intent', async () => {
    await note('Add a citation.')
    await note('Show a study.')
    expect((await scan()).suggestions).toEqual([])
  })

  it('checks every batch of long active definitions and sends bounded states', async () => {
    for (let i = 0; i < 19; i++) await add({ label: 'Marker ' + i, ask: 'א'.repeat(493) + i })
    const last = await add({ label: 'Missing', ask: 'Keep the first line verbatim.' })
    expect(last.status).toBe(201)
    await note('Do not change the opening sentence.')
    await note('Preserve the first sentence.')
    expect((await scan()).suggestions).toEqual([])
    const requests = asked.flatMap((item) => Object.values(item.state))
    expect(requests.length).toBeGreaterThan(1)
    for (const post of requests) expect(Buffer.byteLength(post.text)).toBeLessThan(17_000)
    expect(JSON.stringify(requests)).toContain(last.marker.ask)
  })

  it('checks replacement asks only on their target and ranks removed revisions alongside defaults', async () => {
    const { marker } = await add({ label: 'Cut repetition', ask: 'Remove repeated ideas. Keep examples and numbers.', slot: 'shorter' })
    const old = await note('Drop duplicate ideas.', 'shorter')
    await resolve([old.id])
    await note('Cut repetition.', marker.kind)
    await note('Cut repetition.', marker.kind)
    const post = (text) => made({ post_id: 'p1', target: 'post', kind: 'note', note: text })
    await post('Remove duplicate ideas.')
    await post('Cut repetition.')
    const result = await scan()
    expect(result.suggestions).toEqual([expect.objectContaining({ targets: ['post'], matches: 2 })])
    expect(result.kinds_used).toContainEqual({ source: 'override', kind: marker.kind, marker_id: marker.id, label: marker.label, color: marker.color, slot: 'shorter', count: 2 })
    await send(`/mark-kinds/${marker.id}`, { method: 'DELETE' })
    const restored = await scan()
    expect(restored.suggestions).toEqual([expect.objectContaining({ targets: ['text', 'post'], matches: 5 })])
    expect(restored.kinds_used).toEqual(result.kinds_used)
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
