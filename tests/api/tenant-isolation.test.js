// @vitest-environment node
// Every route under /drafts/:id must refuse a second user (404) and a signed-out caller (401), and
// must leave the first user's draft unchanged. Each route gets a valid body and a real post id,
// because some routes check the body before they check the owner.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({ putBlob: vi.fn(), deleteBlobUrls: vi.fn(async () => {}) }))

import { ROUTES, route } from '../../server/router.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

const POST_ID = 'p1'
const MARK_ID = '00000000-0000-4000-8000-0000000000aa'

// Requests for each draft route, keyed as "METHOD /path" (as in ROUTES). A route not listed here
// fails the test below, so a new draft route cannot ship without an isolation case.
const CASES = {
  'GET /drafts/:id': {},
  'PATCH /drafts/:id': { body: { title: 'hacked' } },
  'POST /drafts/:id/publish': {},
  'POST /drafts/:id/duplicate': {},
  'GET /drafts/:id/export': { search: '?format=text' },
  'GET /drafts/:id/outline': {},
  'DELETE /drafts/:id': {},
  'POST /drafts/:id/share-tokens': {},
  'DELETE /drafts/:id/share-tokens': {},
  'DELETE /drafts/:id/share-tokens/:token': {},
  'PATCH /drafts/:id/posts/:postId': { body: { text: 'hacked' } },
  'POST /drafts/:id/posts': { body: { text: 'hacked' } },
  'DELETE /drafts/:id/posts/:postId': {},
  'POST /drafts/:id/posts/:postId/upload-links': {},
  'POST /drafts/:id/posts/:postId/move': { body: { position: 1 } },
  'POST /drafts/:id/images': { body: { url: 'https://example.com/a.png', post_id: POST_ID } },
  'DELETE /drafts/:id/images': { body: { post_id: POST_ID } },
  'GET /drafts/:id/revisions': {},
  'GET /drafts/:id/revisions/:seq': {},
  'POST /drafts/:id/revisions/:seq/restore': {},
  'GET /drafts/:id/share-views': {},
  'DELETE /drafts/:id/share-views': {},
  'GET /drafts/:id/rows': {},
  'POST /drafts/:id/lock': { body: { title: null, posts: [], titles: [], versions: [] } },
  'POST /drafts/:id/unlock': { body: { title: 'hacked', posts: [], titles: [], versions: [] } },
  'GET /drafts/:id/marks': {},
  'GET /drafts/:id/marks/history': {},
  'POST /drafts/:id/marks/:markId/reopen': { body: { post_id: POST_ID, start: 0, end: 5, quote: 'hello' } },
  'GET /drafts/:id/marks/deliveries': {},
  'POST /drafts/:id/marks/go': { body: {
    bot_hook_id: crypto.randomUUID(), request_id: crypto.randomUUID(), version: 1, marks_etag: '"1.test"',
    hook_updated_at: '2026-12-29T00:00:00.000Z', mark_ids: [MARK_ID]
  } },
  'POST /drafts/:id/marks': { body: { post_id: POST_ID, start: 0, end: 5, quote: 'hello', kind: 'hebrew' } },
  'POST /drafts/:id/marks/resolve': { body: { ids: ['00000000-0000-4000-8000-0000000000aa'] } },
  'PATCH /drafts/:id/marks/:markId': { body: { kind: 'voice' } },
  'GET /drafts/:id/rule-check': {},
  'GET /drafts/:id/rule-check/preset': {},
  'PUT /drafts/:id/rule-check/preset': { body: { preset: 'Default' } },
  'POST /drafts/:id/rule-check/verdicts': { body: { version: 1, verdicts: [{ rule_id: 'default:voice', rule_version: 1, result: 'pass' }] } },
  'POST /drafts/:id/rule-check/judge': { body: { version: 1 } }
}

const draftRoutes = ROUTES.filter((entry) => entry.path.startsWith('/drafts/:id'))
const keyOf = (entry) => `${entry.method} ${entry.path}`

let db
let alice
let bob
let bobCookie

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  bob = await db.insertUser({ github_id: 2, login: 'bob' })
  bobCookie = await db.cookieFor(bob)
})

describe('draft routes know their isolation case', () => {
  it('has a case for every /drafts/:id route, and no case for a route that does not exist', () => {
    const known = new Set(draftRoutes.map(keyOf))
    expect(draftRoutes.map(keyOf).filter((key) => !CASES[key])).toEqual([])
    expect(Object.keys(CASES).filter((key) => !known.has(key))).toEqual([])
  })
})

describe('tenant isolation on /drafts/:id routes', () => {
  it.each(draftRoutes.map((entry) => [keyOf(entry), entry]))('%s', async (key, entry) => {
    const spec = CASES[key]
    if (!spec) throw new Error(`no isolation case for ${key}`)
    const draft = await db.insertDraft(alice.id, {
      title: 'alice draft',
      posts: [{ id: POST_ID, text: 'hello', images: [], embeddedTweet: null }]
    })
    // A real share link of alice's, so a revoke by bob has a row to (wrongly) delete.
    const { rows: link } = await db.pg.query(
      'insert into share_tokens (draft_id, created_by) values ($1, $2) returning token',
      [draft.id, alice.id]
    )
    const path =
      entry.path
        .replace('/:postId', `/${POST_ID}`)
        .replace('/:token', `/${link[0].token}`)
        .replace('/:seq', '/1')
        .replace('/:markId', `/${MARK_ID}`)
        .replace('/:id', `/${draft.id}`) + (spec.search ?? '')
    const send = (cookie) => route(apiRequest(`/api${path}`, { method: entry.method, body: spec.body, cookie }))

    // One view of alice's link, so a clear by bob has a row to (wrongly) delete.
    await db.pg.query(
      "insert into share_link_views (draft_id, owner_id, link_ref, format, dedupe_key) values ($1, $2, 'a1b2c3d4e5f60718', 'html', 'anon:-|-')",
      [draft.id, alice.id]
    )
    await db.pg.query("insert into feature_flags (name, audience, value) values ('marks', 'all', 'on'), ('mark_hooks', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
    await db.pg.query("insert into draft_marks (id, draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, $3, $4, 'hebrew', 0, 5, 'hello')", [MARK_ID, draft.id, alice.id, POST_ID])
    const marks = await db.pg.query('select * from draft_marks where draft_id = $1', [draft.id])
    // The same for an answer to one of alice's writing rules (#1053).
    await db.pg.query("insert into feature_flags (name, audience, value) values ('writing_rules', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
    await db.pg.query("insert into draft_rule_verdicts (draft_id, user_id, rule_ref, judge, rule_version, body) values ($1, $2, 'default:voice', 'web', 1, 'alice answer')", [draft.id, alice.id])
    const answers = await db.pg.query('select * from draft_rule_verdicts')
    const before = await db.pg.query('select * from drafts where id = $1', [draft.id])
    const shares = await db.pg.query('select count(*)::int as n from share_tokens where draft_id = $1', [draft.id])

    expect((await send(bobCookie)).status).toBe(404)
    expect((await send(undefined)).status).toBe(401)

    const after = await db.pg.query('select * from drafts where id = $1', [draft.id])
    expect(after.rows).toEqual(before.rows)
    expect((await db.pg.query('select * from draft_marks where draft_id = $1', [draft.id])).rows).toEqual(marks.rows)
    expect((await db.pg.query('select * from draft_rule_verdicts')).rows).toEqual(answers.rows)
    const sharesAfter = await db.pg.query('select count(*)::int as n from share_tokens where draft_id = $1', [draft.id])
    expect(sharesAfter.rows[0].n).toBe(shares.rows[0].n)
    const views = await db.pg.query('select count(*)::int as n from share_link_views where draft_id = $1', [draft.id])
    expect(views.rows[0].n).toBe(1)
  })
})
