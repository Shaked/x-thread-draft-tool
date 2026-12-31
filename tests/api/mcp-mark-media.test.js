// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { issuePair } from '../../server/oauth/tokens.js'
import { isCleanServerText } from '../../server/mcp/language.js'
import { markKindOf } from '../../src/utils/markKinds.js'
import { APP_URL, setupTestDb } from './helpers/db.js'

const MCP = `${APP_URL}/api/mcp`
const IMAGE = 'https://img.test/one.png'
const EMBED = 'https://x.com/someone/status/1234567890'
const POSTS = () => [
  { id: 'p1', text: 'שלום עולם', images: ['https://img.test/zero.png', IMAGE], embeddedTweet: EMBED },
  { id: 'p2', text: 'Second post', images: [], embeddedTweet: null }
]

let db
let alice
let token
let draft

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  await db.pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_mcp_test', 'registered', 'Test') on conflict do nothing")
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  const { rows } = await db.pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_mcp_test', 'drafts', $2) returning id", [alice.id, MCP])
  token = (await issuePair(rows[0].id)).access_token
  await db.pg.query("insert into feature_flags (name, audience, value) values ('marks', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
  draft = await db.insertDraft(alice.id, { title: 'Media marks', posts: POSTS() })
})

async function call(name, args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
  const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }))
  return (await res.json()).result
}
const texts = (result) => result.content.map((part) => part.text)

let made = 0
async function addMark(postId, target, kind, { quote = '', note = '', options = null } = {}) {
  const { rows } = await db.pg.query(
    "insert into draft_marks (draft_id, user_id, post_id, target, kind, start_at, end_at, quote, note, options, created_at) values ($1, $2, $3, $4, $5, 0, 1, $6, $7, $8::jsonb, now() + make_interval(secs => $9)) returning id",
    [draft.id, alice.id, postId, target, kind, quote, note, options && JSON.stringify(options), ++made]
  )
  return rows[0].id
}

const meaning = (id) => `- ${markKindOf(id).en} ${markKindOf(id).he}`

describe('get_draft with marks on media and whole posts', () => {
  it('sends a length request as a text edit and keeps the long-post confirmation in force', async () => {
    const note = 'להוסיף חמישה תווים'
    const id = await addMark('p2', 'post', 'post_length', { note })
    const result = await call('get_draft', { id: draft.id })
    const text = texts(result).find(part => part.startsWith('Marks to fix: '))
    expect(text).toContain(meaning('post_length'))
    expect(text).toContain(`Post 2, the whole post (כל הפוסט), Post length (אורך הפוסט), mark ${id}`)
    expect(text).toContain('   > ' + note)
    expect(text).not.toContain('remove_image')
    expect(result.structuredContent.marks).toMatchObject([{ id, post_id: 'p2', target: 'post', kind: 'post_length', note }])
    const denied = await call('update_post', { id: draft.id, post_id: 'p2', text: 'a'.repeat(281), resolve_marks: [id] })
    expect(denied.isError).toBe(true)
    const edited = await call('update_post', { id: draft.id, post_id: 'p2', text: 'Second post works', resolve_marks: [id] })
    expect(edited.isError).toBe(false)
    expect((await call('get_draft', { id: draft.id })).structuredContent.marks ?? []).toEqual([])
  })

  it('asks for a GIF in English and Hebrew, apart from the image request on the same post', async () => {
    const image = await addMark('p2', 'post', 'add_image')
    const gif = await addMark('p2', 'post', 'add_gif', { note: 'חתול מוחא כפיים' })
    const result = await call('get_draft', { id: draft.id })
    const text = texts(result).find((part) => part.startsWith('Marks to fix: 2'))
    expect(text).toContain(meaning('add_gif'))
    expect(text).toContain('the address of the .gif file itself (at most 4 MB)')
    expect(text).toContain(`Post 2, the whole post (כל הפוסט), Add a GIF (להוסיף גיף), mark ${gif}`)
    expect(text).toContain('   > חתול מוחא כפיים')
    expect(isCleanServerText(text.split('\n').filter((line) => !line.startsWith('   >')).join('\n'))).toBe(true)
    const cleared = await call('update_post', { id: draft.id, post_id: 'p2', resolve_marks: [gif] })
    expect(cleared.structuredContent).toEqual({ cleared: [gif], not_found: [], open: 1 })
    expect((await call('get_draft', { id: draft.id })).structuredContent.marks).toMatchObject([{ id: image, kind: 'add_image' }])
  })

  it('links search and embed in both languages and JSON while keeping two descriptions and a removal separate', async () => {
    const remove = await addMark('p1', 'image', 'remove', { quote: IMAGE })
    const first = await addMark('p1', 'post', 'add_image', { note: 'Launch photo' })
    const second = await addMark('p1', 'post', 'add_image', { note: 'תמונה של הצוות' })
    const mine = await addMark('p1', 'post', 'find_mine', { note: 'My launch post' })
    const embed = await addMark('p1', 'post', 'add_embed')
    const both = await call('get_draft', { id: draft.id })
    const text = texts(both).find((part) => part.startsWith('Marks to fix: '))
    expect(text).toContain(`embed that result for mark ${embed}`)
    expect(text).toContain('להטמיע את הפוסט שנמצא')
    expect(text).toContain('   > My launch post')
    expect(text).toContain('   > Launch photo')
    expect(text).toContain('   > תמונה של הצוות')
    expect(isCleanServerText(text.split('\n').filter((line) => !line.startsWith('   >')).join('\n'))).toBe(true)
    expect(both.structuredContent.marks).toMatchObject([
      { id: remove, target: 'image', quote: IMAGE, image_index: 2 },
      { id: first, note: 'Launch photo' },
      { id: second, note: 'תמונה של הצוות' },
      { id: mine, linked_mark_id: embed, note: 'My launch post' },
      { id: embed, linked_mark_id: mine, note: '' }
    ])
    const cleared = await call('update_post', { id: draft.id, post_id: 'p1', resolve_marks: [first] })
    expect(cleared.structuredContent).toEqual({ cleared: [first], not_found: [], open: 4 })
    const after = await call('get_draft', { id: draft.id })
    expect(after.structuredContent.marks.map((mark) => mark.id)).toEqual([remove, second, mine, embed])
  })

  it('a text-only client reads where each mark is, what it asks, a diagram\'s choices and the note, in English and Hebrew', async () => {
    const image = await addMark('p1', 'image', 'remove', { quote: IMAGE })
    const embed = await addMark('p1', 'embed', 'note', { quote: EMBED, note: 'is this the right post?' })
    const diagram = await addMark('p2', 'post', 'diagram', { note: 'idea → draft → post', options: { language: 'he', direction: 'rtl' } })
    const mine = await addMark('p2', 'post', 'find_mine', { note: 'my post about drafts from last year' })
    const result = await call('get_draft', { id: draft.id })
    expect(result.isError).toBe(false)
    const text = texts(result).find((part) => part.startsWith('Marks to fix: '))
    const ref = (id) => `${id}@${result.structuredContent.marks.find((mark) => mark.id === id).revision}`
    expect(text).toBe(
      [
        "Marks to fix: 4. The user marked these words for you; a mark's note is the user's own request for that text. When given mark IDs, handle only those IDs, even for linked marks. Leave missing or uncertain targets open. Otherwise fix all marks of a post in one update_post. List only completed marks in resolve_marks, each as id@revision.",
        'סימונים לתיקון: 4. המשתמש סימן את המילים האלה בשבילך; הערה בסימון היא בקשה של המשתמש עצמו לגבי הטקסט הזה. אם נבחרו מזהי סימונים, לטפל רק בהם גם אם יש סימונים מקושרים. להשאיר פתוחים סימונים שהיעד שלהם חסר או לא ברור. אחרת לתקן את כל הסימונים של פוסט בעדכון אחד. לסגור רק סימונים שטופלו, כל אחד עם המזהה המלא כמו שהוא כתוב כאן.',
        'For media requests, change what the post shows using remove_image, add_image_from_url, or embeddedTweet of update_post. Then clear it with update_post and resolve_marks.',
        'בבקשות מדיה יש לשנות את מה שהפוסט מציג, למשל להסיר או להוסיף תמונה, או להחליף את הפוסט המוטמע. אחר כך לסגור אותו.',
        '',
        'What each mark means (מה כל סימון אומר):',
        meaning('remove'),
        `- My note: ${markKindOf('note').en} ${markKindOf('note').he}`,
        meaning('diagram'),
        meaning('find_mine'),
        '',
        `1. Post 1, image 2 (תמונה 2), Remove it (להסיר), mark ${ref(image)}`,
        '   Image (תמונה):',
        `   > ${IMAGE}`,
        '',
        `2. Post 1, the embedded post (הפוסט המוטמע), My note (הערה שלי), mark ${ref(embed)}`,
        '   Embedded post (פוסט מוטמע):',
        `   > ${EMBED}`,
        '   Note (הערה):',
        '   > is this the right post?',
        '',
        `3. Post 2, the whole post (כל הפוסט), Make a diagram (ליצור תרשים), mark ${ref(diagram)}`,
        '   Diagram (תרשים): words in Hebrew, flow right to left (מילים בעברית, זרימה מימין לשמאל)',
        '   Note (הערה):',
        '   > idea → draft → post',
        '',
        `4. Post 2, the whole post (כל הפוסט), Find in my X posts (לחפש בפוסטים שלי), mark ${ref(mine)}`,
        '   Note (הערה):',
        '   > my post about drafts from last year'
      ].join('\n')
    )
    const server = text.split('\n').filter((line) => !line.startsWith('   >')).join('\n')
    expect(isCleanServerText(server)).toBe(true)
  })

  it('a JSON-only client finds the target, the image\'s place and address, and the options', async () => {
    const image = await addMark('p1', 'image', 'diagram', { quote: IMAGE, options: { language: 'en', direction: 'ttb' } })
    const whole = await addMark('p2', 'post', 'add_image', { note: 'the sea' })
    const { structuredContent: body } = await call('get_draft', { id: draft.id })
    expect(body.marks).toMatchObject([
      { id: image, post_id: 'p1', post_index: 1, target: 'image', kind: 'diagram', quote: IMAGE, image_index: 2, start: null, end: null, options: { language: 'en', direction: 'ttb' }, status: 'ok' },
      { id: whole, post_id: 'p2', post_index: 2, target: 'post', kind: 'add_image', quote: '', note: 'the sea', options: null, status: 'ok' }
    ])
    expect(Object.keys(body.mark_kinds).sort()).toEqual(['add_image', 'diagram'])
  })

  it('says when the marked image or embedded post is no longer in the post', async () => {
    await addMark('p1', 'image', 'remove', { quote: 'https://img.test/gone.png' })
    await addMark('p1', 'embed', 'remove', { quote: 'https://x.com/other/status/1' })
    const text = texts(await call('get_draft', { id: draft.id })).find((part) => part.startsWith('Marks to fix: '))
    expect(text).toContain(', an image (תמונה), Remove it (להסיר), mark ')
    expect(text).toContain(', the image is no longer in the post (התמונה כבר לא בפוסט)')
    expect(text).toContain(', the embedded post changed or was removed (הפוסט המוטמע השתנה או הוסר)')
  })

  it('remove_image with the mark\'s address, then update_post with only resolve_marks, clears the mark', async () => {
    const image = await addMark('p1', 'image', 'remove', { quote: IMAGE })
    const removed = await call('remove_image', { draftId: draft.id, url: IMAGE })
    expect(removed.isError).toBe(false)
    const cleared = await call('update_post', { id: draft.id, post_id: 'p1', resolve_marks: [image] })
    expect(cleared.structuredContent).toEqual({ cleared: [image], not_found: [], open: 0 })
    const { rows } = await db.pg.query('select posts from drafts where id = $1', [draft.id])
    expect(rows[0].posts[0].images).toEqual(['https://img.test/zero.png'])
  })
})
