// @vitest-environment node
// #405 (B1 a): an assistant reads a draft with get_draft, then edits it. The edit's result must show the draft as
// saved after the edit (the new text and version), never the state get_draft showed before it.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { uiResourceUri } from '../../server/mcp/ui/index.js'
import { changesFrom, threadFrom } from '../../server/mcp/ui/client.js'
import { changeMeta } from '../../server/mcp/edit-result.js'
import { changesOf } from '../../src/utils/draftChanges.js'
import { APP_URL, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const EDIT_TOOLS = ['update_draft', 'add_post', 'update_post', 'remove_post', 'move_post', 'remove_image', 'add_image_from_url']
let db
let token

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing")
  const alice = await db.insertUser({ github_id: 1, login: 'alice' })
  const { rows } = await db.pg.query(
    "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id",
    [alice.id, MCP]
  )
  token = (await issuePair(rows[0].id)).access_token
  const posts = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `p${n}`, text: `old post ${n}`, images: [], embeddedTweet: null }))
  db.draft = await db.insertDraft(alice.id, { title: 'Six', posts })
})

async function rpc(method, params) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }))
  return (await res.json()).result
}
const call = (name, args) => rpc('tools/call', { name, arguments: args })

describe('#405: get_draft, then update_post', () => {
  // #984: by default an edit draws no card; the flag mcp_write_card at every_write gives each edit tool the thread view again.
  it('by default no edit tool shows a view: the card comes from get_draft at the end', async () => {
    const { tools } = await rpc('tools/list', {})
    for (const name of EDIT_TOOLS) expect(tools.find((tool) => tool.name === name)._meta?.['openai/outputTemplate'], name).toBeUndefined()
  })

  it('with mcp_write_card at every_write, every edit tool shows the thread view', async () => {
    await db.pg.query("insert into feature_flags (name, audience, value) values ('mcp_write_card', 'all', 'every_write')")
    try {
      const { tools } = await rpc('tools/list', {})
      const uri = uiResourceUri('thread')
      for (const name of EDIT_TOOLS) expect(tools.find((tool) => tool.name === name)._meta?.['openai/outputTemplate'], name).toBe(uri)
    } finally {
      await db.pg.query("delete from feature_flags where name = 'mcp_write_card'")
    }
  })

  it('the edit result carries the new text and version for the view, and no text from before the edit', async () => {
    const read = await call('get_draft', { id: db.draft.id })
    const edited = await call('update_post', { id: db.draft.id, post_id: 'p2', text: 'new post 2', version: read.structuredContent.draft.version })
    expect(edited.isError).toBe(false)
    expect(edited._meta['x-thread/posts'].map((post) => post.text)).toEqual(['old post 1', 'new post 2', 'old post 3', 'old post 4', 'old post 5', 'old post 6'])
    expect(edited._meta['x-thread/outline'].version).toBe(read.structuredContent.draft.version + 1)
    // #405 (b): the view's posts hold no text from before the edit; the changes hold the one changed post, before and after.
    expect(JSON.stringify(edited._meta['x-thread/posts'])).not.toContain('old post 2')
    expect(edited._meta['x-thread/changes']).toMatchObject({ version: 2, post_count: 6, known: true, full: false })
    expect(edited._meta['x-thread/changes'].posts).toEqual([{ id: 'p2', status: 'edited', index: 2, before: 'old post 2', after: 'new post 2' }])
    // The text: only the changed post as it is now, never the rest of the draft (the view has the text before).
    const text = edited.content.slice(1).map((part) => part.text).join('\n')
    expect(text).toMatch(/^\*\*Post 2\/6\*\*, edited/)
    expect(edited.content.at(-1).text).toMatch(/ Saved\. Say what changed\. Use this version for the next write, with no get_draft in between unless you lack text, images or marks\. After the last write, call get_draft once with view card to show the thread\.$/) // #390: the hint is in the state line (#984: the next step, by default)
    expect(text).toContain('**Post 2/6**, edited\n> new post 2')
    expect(text).not.toMatch(/old post/)
    // A replay (the same text again) writes nothing: one short line, not the whole draft.
    const replay = await call('update_post', { id: db.draft.id, post_id: 'p2', text: 'new post 2' })
    expect(replay.content.slice(1).map((part) => part.text)).toEqual(['Nothing changed.', expect.stringMatching(/^Draft \S+, version 2, 6 posts/)])
  })

  // #1021: the JSON describes only the changed posts, and the view must draw the same card as from the full outline.
  it.each([
    ['update_post', { post_id: 'p3', text: 'new' }, [3]],
    ['update_post', { post_id: 'p3', text: 'old post 3' }, []],
    ['add_post', { text: 'new' }, [7]],
    ['move_post', { post_id: 'p1', position: 5 }, [5]],
    ['remove_post', { post_id: 'p2' }, []],
    ['update_draft', { title: 'Renamed' }, []]
  ])('%s %j: the JSON describes only posts %j, and the view gets every post', async (name, args, described) => {
    const result = await call(name, { id: db.draft.id, ...args })
    const { draft } = result.structuredContent
    expect(draft.posts_listed).toBe('changed')
    expect(draft.posts.flatMap((post) => post.index ?? [])).toEqual(described)
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent)
    const whole = { ...result, structuredContent: { ...result.structuredContent, draft: result._meta['x-thread/outline'] } }
    expect(threadFrom(result)).toEqual(threadFrom(whole))
    expect(threadFrom(result).posts).toEqual(result._meta['x-thread/posts'])
    expect(threadFrom(result).posts).toHaveLength(draft.post_count)
    expect(changesFrom(result)).not.toBeNull()
  })

  // #1021: a write's JSON leaves out per-post fields that say nothing; the outline tool and the view keep them.
  it('create, duplicate and restore give per post its id, index, chars and preview, and over_limit or image_count only when they say something', async () => {
    const long = 'x'.repeat(300)
    const created = await call('create_draft', { posts: [{ text: 'short' }, { text: long, images: [{ url: 'https://store.public.blob.vercel-storage.com/a.png' }] }], allow_long: true })
    const { id, posts } = created.structuredContent.draft
    expect(posts).toEqual([
      { id: expect.any(String), index: 1, chars: 5, preview: 'short' },
      { id: expect.any(String), index: 2, chars: 300, preview: 'x'.repeat(40), over_limit: true, image_count: 1 }
    ])
    expect(JSON.parse(created.content[0].text)).toEqual(created.structuredContent)
    expect(created._meta['x-thread/outline'].posts[0]).toMatchObject({ remaining: 275, over_limit: false, image_count: 0 })
    const copy = await call('duplicate_draft', { id: db.draft.id })
    expect(Object.keys(copy.structuredContent.draft.posts[0])).toEqual(['id', 'index', 'chars', 'preview'])
    await call('update_draft', { id: db.draft.id, title: 'Renamed' })
    const [first] = (await call('list_revisions', { id: db.draft.id })).structuredContent.revisions.slice(-1)
    const restored = await call('restore_revision', { id: db.draft.id, revision: first.seq ?? first.revision, version: 2 })
    expect(restored.isError).toBe(false)
    expect(Object.keys(restored.structuredContent.draft.posts[0])).toEqual(['id', 'index', 'chars', 'preview'])
    const read = await call('get_draft_outline', { id })
    expect(read.structuredContent.draft.posts[0]).toMatchObject({ remaining: 275, over_limit: false, image_count: 0 })
  })

  it('routing: most posts changed, or fewer than 4 posts, shows the whole draft; a move lists only the moved post', async () => {
    const posts = (await call('get_draft', { id: db.draft.id })).structuredContent.draft.posts
    const moved = await call('move_post', { id: db.draft.id, post_id: 'p6', position: 1 })
    expect(moved._meta['x-thread/changes'].posts).toEqual([{ id: 'p6', status: 'moved', index: 1, from: 6, before: 'old post 6', after: 'old post 6' }])
    const rewritten = await call('update_draft', { id: db.draft.id, posts: posts.map((post) => ({ ...post, text: `new ${post.text}` })) })
    expect(rewritten._meta['x-thread/changes']).toMatchObject({ known: true, full: true })
    expect(rewritten.content.at(-2).text).toMatch(/^Thread "Six", 6 posts, saved as a draft\./)
    await call('remove_post', { id: db.draft.id, post_id: 'p1' })
    await call('remove_post', { id: db.draft.id, post_id: 'p2' })
    const small = await call('update_post', { id: db.draft.id, post_id: 'p3', text: 'three' })
    expect(small._meta['x-thread/changes']).toMatchObject({ post_count: 4, full: false })
    const three = await call('remove_post', { id: db.draft.id, post_id: 'p4' })
    expect(three._meta['x-thread/changes']).toMatchObject({ post_count: 3, full: true })
  })

  it('a post with no id is not shown as removed; a repeated id shows the whole draft (Opus and Codex review on PR 422)', async () => {
    const posts = [{ text: 'no id' }, { id: 'd', text: 'd' }, { id: 'e', text: 'e' }, { id: 'f', text: 'f' }]
    await db.pg.query('update drafts set posts = $2::jsonb where id = $1', [db.draft.id, JSON.stringify(posts)])
    const added = await call('add_post', { id: db.draft.id, text: 'new', post_id: 'n' })
    expect(added._meta['x-thread/changes']).toMatchObject({ full: false, posts: [{ status: 'added', id: 'n' }] })
    // 5 posts, so 4 remain: only the repeated id makes it show the whole draft (not the under-4-posts rule).
    const twice = ['d', 'd', 'e', 'f', 'g'].map((id, i) => ({ id, text: `${id} ${i}` }))
    await db.pg.query('update drafts set posts = $2::jsonb where id = $1', [db.draft.id, JSON.stringify(twice)])
    const removed = await call('remove_post', { id: db.draft.id, post_id: 'd' })
    expect(removed._meta['x-thread/changes']).toMatchObject({ known: true, full: true, post_count: 4 })
    expect(removed.content.at(-2).text).toMatch(/^Thread "Six", 4 posts, saved as a draft\./)
    const one = (ids) => ({ version: 1, posts: ids.map((id) => ({ id, text: id })) })
    expect(changeMeta(one(['a', 'b', 'c', 'd', 'e']), { ...one(['a', 'b', 'c', 'd', 'x']), version: 2 })).toMatchObject({ full: false })
    expect(changeMeta(one(['a', 'a', 'c', 'd', 'e']), { ...one(['a', 'a', 'c', 'd', 'x']), version: 2 })).toMatchObject({ full: true })
  })

  it('another write between the read and this one: the state before is not known, so the whole draft is shown', () => {
    const before = { title: 'T', version: 3, posts: [{ id: 'a', text: 'x' }] }
    expect(changeMeta(before, { ...before, version: 5 })).toMatchObject({ known: false, full: true, posts: [] })
    expect(changeMeta(null, before)).toMatchObject({ known: false, full: true })
  })

  it('a long draft with one post moved lists that post only, in bounded memory (Codex review on PR 422)', () => {
    const posts = Array.from({ length: 8000 }, (_, i) => ({ id: `p${i}`, text: `${i}` }))
    const { posts: changed } = changesOf({ posts }, { posts: [...posts.slice(1), posts[0]] })
    expect(changed.map((c) => [c.status, c.id, c.index, c.from])).toEqual([['moved', 'p0', 8000, 1]])
  })

  it('a refused stale edit says so in text, with no view data', async () => {
    await call('update_post', { id: db.draft.id, post_id: 'p2', text: 'first edit', version: 1 })
    const stale = await call('update_post', { id: db.draft.id, post_id: 'p3', text: 'second edit', version: 1 })
    expect(stale.isError).toBe(true)
    expect(stale._meta).toBeUndefined()
    expect(stale.content).toHaveLength(1)
    expect(stale.content[0].text).toContain('Nothing was saved: the draft changed since you read it. Call get_draft_outline once')
  })

  it('a version above 2147483647 is a tool argument error, not a 400 from the database, and writes nothing (#474)', async () => {
    const args = { id: db.draft.id, post_id: 'p2', text: 'too late' }
    for (const version of [2147483648, 99999999999999]) {
      const refused = await call('update_post', { ...args, version })
      expect(refused.isError).toBe(true)
      expect(refused.content[0].text).toBe('Invalid argument version: must be at most 2147483647')
    }
    const edge = await call('update_post', { ...args, version: 2147483647 })
    expect(edge.content[0].text).toContain('Nothing was saved: the draft changed since you read it')
    const { rows } = await db.pg.query('select version from drafts where id = $1', [db.draft.id])
    expect(rows[0].version).toBe(1)
  })
})

// #405: the note says the result has the post text, so the assistant need not fetch it. Only duplicate_draft, whose
// result is the outline alone, keeps the old note that sends it to get_draft.
describe('#405 and #984: the result note on each draft tool', () => {
  // The note before #984: the flag mcp_write_card at every_write.
  const RESULT_NOTE = 'use the text, not get_draft.'
  // #984, by default (get_draft_only): the same number of words, with the next step, so the discovery floors do not move.
  const NO_CARD_NOTE = 'use the text, finally call get_draft once.'
  const OLD_NOTE = 'use get_draft for the text.'
  const NOTE_TOOLS = ['update_draft', 'add_post', 'update_post', 'remove_post', 'move_post', 'remove_image', 'create_draft', 'create_thread_from_text']
  const descriptionOf = async (name) => ((await rpc('tools/list', {})).tools.find((tool) => tool.name === name)?.description ?? '')

  afterEach(async () => {
    await db.pg.query("delete from feature_flags where name = 'mcp_write_card'")
  })

  it('#984: by default the eight tools that return post text say to call get_draft once; duplicate_draft keeps the old note', async () => {
    for (const name of NOTE_TOOLS) {
      const description = await descriptionOf(name)
      expect(description, name).toContain(NO_CARD_NOTE)
      expect(description, name).not.toContain(RESULT_NOTE)
      expect(description, name).not.toContain(OLD_NOTE)
    }
    const duplicate = await descriptionOf('duplicate_draft')
    expect(duplicate).toContain(OLD_NOTE)
    expect(duplicate).not.toContain(NO_CARD_NOTE)
    expect(duplicate).not.toContain(RESULT_NOTE)
  })

  it('#984: with mcp_write_card at every_write, the eight keep the result note before #984, and add_image_from_url has none', async () => {
    await db.pg.query("insert into feature_flags (name, audience, value) values ('mcp_write_card', 'all', 'every_write')")
    for (const name of NOTE_TOOLS) {
      const description = await descriptionOf(name)
      expect(description, name).toContain(RESULT_NOTE)
      expect(description, name).not.toContain(NO_CARD_NOTE)
    }
    expect(await descriptionOf('add_image_from_url')).not.toContain(NO_CARD_NOTE)
  })
})
