// @vitest-environment node
// docs/plans/draft-marks.md Task 2: how marks are stored and read: resolve, the ETag, has_marks in GET /drafts/:id, the statement order,
// a lock at the same time, and sealing. What the routes answer and refuse is in marks.test.js.
// Real route(), real SQL (PGlite). The setup is helpers/marks.js on the lock-draft one (helpers/lock-draft.js): the owner has a user key, so a draft can be locked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The editor's offline copy (IndexedDB): the lock helper forgets it after a lock. An image from a link: never used here.
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { setQueryImpl } from '../../server/db.js'
import { SEALED_RE, deriveKeys, loadMasters, open } from '../../server/data-crypto.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { call, carol, db, lockUpload } from './helpers/lock-draft.js'
import { NIL, POSTS, TEXT_1, body, count, draft, list, made, patch, post, resolve, rows, setFlag, useMarksSetup } from './helpers/marks.js'

useMarksSetup()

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
    // The draft row first, as a lock takes it (`for update`, then its marks), so a resolve and a lock cannot wait on each other.
    expect(own[0].text).toMatch(/with owned as \(select d\.id, d\.locked, .* from drafts d where d\.id = \$1 and d\.user_id = \$2 for key share of d\),\s*wanted as .*removed as \(delete from draft_marks/s)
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
