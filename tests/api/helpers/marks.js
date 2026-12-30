// Shared setup of the marks route tests: tests/api/marks.test.js and marks-storage.test.js. One file became two so each stays
// well below the per-file time budget (scripts/test-budget.mjs). The test file keeps the vi.mock calls: they are hoisted per file.
import { beforeEach, expect } from 'vitest'
import { call, carol, db, useLockDraftSetup } from './lock-draft.js'

export const TEXT_1 = 'Hello brave new world, hello again'
export const TEXT_2 = 'שלום עולם, זה טקסט בעברית 👩‍💻 ועוד מילה'
export const POSTS = () => [
  { id: 'p1', text: TEXT_1, images: [], embeddedTweet: null },
  { id: 'p2', text: TEXT_2, images: [], embeddedTweet: null }
]
const TEXTS = { p1: TEXT_1, p2: TEXT_2 }
export const NIL = '00000000-0000-4000-8000-000000000000'

export let draft // a live binding: the hook below sets it

export const setFlag = (audience, value) =>
  db.pg.query(
    "insert into feature_flags (name, audience, value) values ('marks', $1, $2) on conflict (name) do update set audience = excluded.audience, value = excluded.value",
    [audience, value]
  )

/** Registers the setup of both marks test files. Call it once at the top of the file. */
export function useMarksSetup() {
  useLockDraftSetup()
  beforeEach(async () => {
    await setFlag('all', 'on')
    draft = await db.insertDraft(carol.id, { title: 'Marks', posts: POSTS() })
  })
}

/** The body of a mark on `word` of post `postId`, as the browser sends it. */
export const body = (postId, word, extra = {}) => {
  const start = TEXTS[postId].indexOf(word)
  expect(start, `${word} is in ${postId}`).toBeGreaterThanOrEqual(0)
  return { post_id: postId, start, end: start + word.length, quote: word, kind: 'hebrew', ...extra }
}
export const marksPath = (id = draft.id) => `/drafts/${id}/marks`
export const post = (data, { id = draft.id, ...options } = {}) => call(marksPath(id), { method: 'POST', body: data, ...options })
export const patch = (markId, data, { id = draft.id, ...options } = {}) => call(`${marksPath(id)}/${markId}`, { method: 'PATCH', body: data, ...options })
export const list = (options = {}) => call(marksPath(options.id ?? draft.id), options)
export const resolve = (ids, { id = draft.id, as, ...options } = {}) => call(`${marksPath(id)}/resolve`, { method: 'POST', body: { ids, as }, ...options })
export const made = async (data, options) => {
  const res = await post(data, options)
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201)
  return (await res.json()).mark
}
export const rows = async (id = draft.id) => (await db.pg.query('select * from draft_marks where draft_id = $1 order by created_at, id', [id])).rows
export const count = async () => (await db.pg.query('select count(*)::int as n from draft_marks')).rows[0].n
export const draftRow = async () => (await db.pg.query('select version, title, posts, updated_at from drafts where id = $1', [draft.id])).rows[0]
export const revisionCount = async () => (await db.pg.query('select count(*)::int as n from draft_revisions where draft_id = $1', [draft.id])).rows[0].n
