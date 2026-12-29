// @vitest-environment node
// #984: the nine write tools of the draft connector draw no thread card by default. get_draft shows the card once, after the
// last write. The feature flag mcp_write_card (server/admin/flags.js) at every_write gives the write tools their card again.
// Each test runs the real MCP route on an in-process database.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { FLAGS } from '../../server/admin/flags.js'
import { threadFrom, unreadDraft } from '../../server/mcp/ui/client.js'
import { uiResourceUri } from '../../server/mcp/ui/index.js'
import { INSTRUCTIONS } from '../../server/mcp/server.js'
import { readSkillResource } from '../../server/mcp/skills.js'
import { getPrompt } from '../../server/mcp/prompts.js'
import { APP_URL, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const NEXT = ' Use this version for the next write, with no get_draft in between unless you lack text, images or marks. After the last write, call get_draft once with view card to show the thread.'
const NO_CARD = ['create_draft', 'create_thread_from_text', 'update_draft', 'add_post', 'update_post', 'remove_post', 'move_post', 'remove_image', 'add_image_from_url']
const THREAD_URI = uiResourceUri('thread')
const DRAFT_ID = '00000000-0000-4000-8000-000000000001'

let db
let token

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_write_card', 'registered', 'Test') on conflict do nothing")
  const alice = await db.insertUser({ github_id: 1, login: 'alice' })
  const { rows } = await db.pg.query(
    "insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_write_card', 'drafts', $2) returning id",
    [alice.id, MCP]
  )
  token = (await issuePair(rows[0].id)).access_token
  await db.pg.query("delete from feature_flags where name = 'mcp_write_card'")
})

async function rpc(method, params) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }))
  return (await res.json()).result
}
const call = (name, args) => rpc('tools/call', { name, arguments: args })
const listed = async () => (await rpc('tools/list', {})).tools
const toolNamed = async (name) => (await listed()).find((tool) => tool.name === name)
// The flag row, set the way the Flags page sets it (audience and value).
const setWriteCard = (audience, value) =>
  db.pg.query(
    `insert into feature_flags (name, audience, value) values ('mcp_write_card', $1, $2)
     on conflict (name) do update set audience = excluded.audience, value = excluded.value`,
    [audience, value]
  )
const lastText = (result) => result.content.at(-1).text
const textsOf = (result) => result.content.map((part) => part.text)

describe('#984: the flag mcp_write_card', () => {
  it('is an admin flag with get_draft_only as its default (the new behaviour) and every_write as the value before #984', () => {
    const flag = FLAGS.find((item) => item.name === 'mcp_write_card')
    expect(flag).toBeDefined()
    expect(flag.chooser).toBe('admin')
    expect(flag.values).toEqual(['get_draft_only', 'every_write'])
    expect(flag.values[0]).toBe('get_draft_only')
    expect(flag.meaning).toContain('get_draft_only')
    expect(flag.meaning).toContain('every_write')
  })
})

describe('#984: tools/list and the view of each write tool', () => {
  it('by default the nine write tools have no view key, and get_draft keeps its view', async () => {
    for (const name of NO_CARD) expect((await toolNamed(name))._meta, name).toBeUndefined()
    expect((await toolNamed('get_draft'))._meta['openai/outputTemplate']).toBe(uiResourceUri('thread'))
  })

  it('#984: by default all nine write tools say to call get_draft once', async () => {
    for (const name of NO_CARD.filter((item) => item !== 'add_image_from_url')) {
      const description = (await toolNamed(name)).description
      expect(description, name).toContain('use the text, finally call get_draft once.')
      expect(description, name).not.toContain('use the text, not get_draft.')
    }
    expect((await toolNamed('add_image_from_url')).description).toContain('Finally call get_draft once.')
  })

  it('keeps authentication and rate counting when the optional flag table is unavailable', async () => {
    await db.pg.query('alter table feature_flags rename to unavailable_flags')
    try {
      expect((await toolNamed('update_post'))._meta).toBeUndefined()
      expect((await call('split_text', { text: 'a short post' })).isError).toBe(false)
      const result = await db.pg.query('select sum(calls)::int as total from mcp_rate_limits')
      expect(result.rows[0].total).toBe(1)
    } finally {
      await db.pg.query('alter table unavailable_flags rename to feature_flags')
    }
  })

  it('#984: with every_write the original descriptions remain', async () => {
    await setWriteCard('all', 'every_write')
    expect((await toolNamed('add_image_from_url')).description).not.toContain('call get_draft once')
    for (const name of NO_CARD.filter((item) => item !== 'add_image_from_url')) {
      expect((await toolNamed(name)).description, name).toContain('use the text, not get_draft.')
    }
  })

  it('with every_write for this account, the nine write tools carry the thread view again', async () => {
    await setWriteCard('all', 'every_write')
    for (const name of NO_CARD) {
      const tool = await toolNamed(name)
      expect(tool._meta, name).toEqual({ ui: { resourceUri: THREAD_URI }, 'ui/resourceUri': THREAD_URI, 'openai/outputTemplate': THREAD_URI })
    }
  })

  it('the list is cached as shared only when the flag gives the default list; with every_write it is private', async () => {
    expect((await rpc('tools/list', {})).cacheScope).toBe('public')
    await setWriteCard('all', 'every_write')
    expect((await rpc('tools/list', {})).cacheScope).toBe('private')
  })

  it('a value for admins only (audience admin) does not change the list of a normal account', async () => {
    await setWriteCard('admin', 'every_write')
    expect((await toolNamed('update_post'))._meta).toBeUndefined()
  })
})

describe('#984: a write result is the same with either value, except the next step in its state line', () => {
  it('by default create_draft ends with the next step; with every_write it ends with the state line before #984', async () => {
    const posts = [{ text: 'One' }, { text: 'Two' }]
    const defaults = await call('create_draft', { title: 'Default', posts })
    expect(defaults.isError).not.toBe(true)
    expect(lastText(defaults).endsWith(NEXT)).toBe(true)
    expect(defaults._meta['x-thread/posts'].map((post) => post.text)).toEqual(['One', 'Two'])

    await setWriteCard('all', 'every_write')
    const flagged = await call('create_draft', { title: 'Flagged', posts })
    expect(flagged.isError).not.toBe(true)
    expect(lastText(flagged)).not.toContain('call get_draft once')
    expect(flagged._meta['x-thread/posts'].map((post) => post.text)).toEqual(['One', 'Two'])
    expect(Object.keys(flagged.structuredContent)).toEqual(Object.keys(defaults.structuredContent))
    expect(textsOf(flagged).length).toBe(textsOf(defaults).length)
  })

  it('by default update_post ends with the next step, its text parts stay, and structuredContent keeps its shape', async () => {
    const made = await call('create_draft', { title: 'Edit', posts: [{ text: 'First' }, { text: 'Second' }] })
    const postId = made.structuredContent.draft.posts[1].id
    const edited = await call('update_post', { id: made.structuredContent.draft.id, post_id: postId, text: 'Second, edited', version: made.structuredContent.draft.version })
    expect(edited.isError).not.toBe(true)
    expect(lastText(edited)).toMatch(/ Use this version for the next write, with no get_draft in between unless you lack text, images or marks\. After the last write, call get_draft once with view card to show the thread\.$/)
    expect(edited._meta['x-thread/posts'].map((post) => post.text)).toEqual(['First', 'Second, edited'])
    expect(edited.structuredContent.draft.version).toBe(made.structuredContent.draft.version + 1)
  })

  it('get_draft keeps its card and has no next step, with either value', async () => {
    const made = await call('create_draft', { title: 'Read', posts: [{ text: 'Only' }] })
    const got = await call('get_draft', { id: made.structuredContent.draft.id })
    expect(got.isError).not.toBe(true)
    expect(lastText(got)).not.toContain('call get_draft once')
    expect(got._meta['x-thread/outline'].posts).toHaveLength(1)
    await setWriteCard('all', 'every_write')
    expect(lastText(await call('get_draft', { id: made.structuredContent.draft.id }))).not.toContain('call get_draft once')
  })
})

describe('#1021: get_draft with view card, the card after the last write', () => {
  const posts = Array.from({ length: 20 }, (_, i) => ({ text: `Post ${i + 1}: ${'words '.repeat(38)}` }))

  it('the view draws the same thread as from a full read; the assistant gets the totals and no post text', async () => {
    const id = (await call('create_draft', { title: 'Long', posts })).structuredContent.draft.id
    const full = await call('get_draft', { id })
    const card = await call('get_draft', { id, view: 'card' })
    expect(card.isError).not.toBe(true)
    const { counts, posts: drawn, ...rest } = threadFrom(card)
    expect(drawn).toEqual(threadFrom(full).posts)
    expect({ counts, ...rest }).toEqual({ ...threadFrom(full), posts: undefined, counts: threadFrom(full).counts })
    expect(unreadDraft(card)).toBeNull()
    expect(card._meta['x-thread/display']).toBeUndefined()

    expect(card.structuredContent.draft).toEqual({
      id, title: 'Long', url: `${APP_URL}/draft/${id}`, version: 1, is_published: false,
      post_count: 20, over_limit_count: 0, image_count: 0, posts_listed: 'none', posts: posts.map(() => ({}))
    })
    expect(JSON.parse(card.content[0].text)).toEqual(card.structuredContent)
    expect(card.content).toHaveLength(2)
    expect(textsOf(card).join('')).not.toContain('words')
    expect(lastText(card)).toMatch(/version 1, 20 posts, 0 over 280, 0 images\..* the user now sees the thread: do not repeat its posts\. If they cannot see it, call get_draft without view for the text\.$/)
    expect(textsOf(card).join('').length).toBeLessThan(800)
    expect(textsOf(full).join('').length).toBeGreaterThan(20 * 38 * 'words '.length)
  })

  it('a host that does not pass on _meta: the view knows it must read the posts itself', async () => {
    const id = (await call('create_draft', { title: 'No meta', posts: posts.slice(0, 2) })).structuredContent.draft.id
    const card = { ...(await call('get_draft', { id, view: 'card' })), _meta: undefined }
    expect(unreadDraft(card)).toBe(id)
    expect(unreadDraft({ content: card.content })).toBe(id)
    expect(unreadDraft({ content: card.content, _meta: { 'x-thread/posts': [] } })).toBe(id)
    const full = { ...(await call('get_draft', { id })), _meta: undefined }
    expect(unreadDraft(full)).toBeNull()
    expect(unreadDraft({ content: full.content })).toBeNull()
    expect(unreadDraft({})).toBeNull()
  })

  it('a draft that does not exist is an error, as in a full read', async () => {
    expect((await call('get_draft', { id: DRAFT_ID, view: 'card' })).isError).toBe(true)
  })
})

describe('#984: the instructions, the skill and the prompts say to call get_draft once at the end', () => {
  it('INSTRUCTIONS says it in English and in Hebrew, and stays within 1024 bytes', () => {
    expect(INSTRUCTIONS).toContain('read the draft once')
    expect(INSTRUCTIONS).toContain('קרא את הטיוטה פעם אחת')
    expect(Buffer.byteLength(INSTRUCTIONS)).toBeLessThanOrEqual(1024)
  })

  it('the skill says it in English and in Hebrew, next to the edit-first rules', () => {
    const skill = readSkillResource('skill://x-thread-drafts/SKILL.md')[0].text
    expect(skill).toContain('call `get_draft` once')
    expect(skill).toContain('קרא ל-get_draft פעם אחת')
    // The next step in workflow step 1 and in the English After-the-edit rule: a loss of either fails here.
    expect(skill).toContain('Show the posts only when no card shows them. Then call `get_draft` once, view card.')
    expect(skill).toContain('Finally, call `get_draft` once, view card.')
  })

  it('the thread prompts and the edit prompts say to call get_draft once after the last write', () => {
    const text = (name, args) => {
      const got = getPrompt(name, args, { origin: APP_URL })
      expect(got.problem, name).toBeUndefined()
      expect(JSON.stringify(got.result), name).toContain('אחרי השמירה האחרונה יש לקרוא ל-get_draft פעם אחת עם view card')
      return JSON.stringify(got.result)
    }
    expect(text('thread_from_notes', { notes: 'A note' })).toContain('call `get_draft` once')
    expect(text('new_thread', { topic: 'Coffee' })).toContain('call `get_draft` once')
    expect(text('tighten_draft', { draft: DRAFT_ID })).toContain('call `get_draft` once')
    expect(text('rewrite_hook', { draft: DRAFT_ID })).toContain('call `get_draft` once')
  })
})
