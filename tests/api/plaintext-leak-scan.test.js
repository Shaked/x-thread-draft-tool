// @vitest-environment node
// Plan H10 (issue #384, epic #273): draft text never reaches the logs, the error answers, the answers a
// second user gets, the admin answers (REST, MCP and "view as") or any table. Since H13b (#389) a test master key is set
// here, so the draft and revision tables hold the text sealed with the server key and are no longer an exception.
// Each draft carries a unique marker in English and in Hebrew, at the start of every field. Every 6-character
// piece of each marker is searched for. All data here is fake. The test seeds once, then checks.
// The locked drafts are in plaintext-leak-scan-locked.test.js and -sealed.test.js; all share helpers/leak-scan.js.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/blob.js', () => ({
  putBlob: vi.fn(async (pathname) => ({ url: `https://blob.test/${pathname}` })),
  deleteBlobUrls: vi.fn(async () => {}),
  listBlobPrefix: vi.fn(async () => ({ files: [], truncated: false }))
}))

import { route } from '../../server/router.js'
import { callTool } from '../../server/mcp/tools.js'
import { ADMIN_TOOLS } from '../../server/mcp/admin-tools.js'
import { openDraft } from '../../server/data-keys.js'
import { looksSealed } from '../../server/data-crypto.js'
import { APP_URL, apiRequest } from './helpers/db.js'
import { ADMIN_WEB, adminKeys, adminSweep, answerOf, asText, captured, hits, isPosthogReport, keyRecord, mcpCall, mcpTokenFor, randomTag, rest, scanFor, seen, startLeakScan, startViewAs, statusOf, stopLeakScan, tableTexts } from './helpers/leak-scan.js'

// Error answers that may hold draft text, each with its reason. The stale-save answer (412, #359) returns
// the current draft to the owner whose request was stale, so the client can merge. It is checked for that one
// caller only (see the 412 tests). Every other error answer is checked.
const OWNER_ONLY_ANSWERS = ['error: stale If-Match (alice REST, owner 412)', 'error: stale restore (alice REST, owner 412)']

const EN = `LEAKMARK-${randomTag()}`
const HE = `סימון-${randomTag()}`
const markerLabel = `MK_${randomTag()}`
const markerAsk = `הוראה-${randomTag()}`
const retainedNote = `שמירה-${randomTag()}`
const leaksIn = scanFor(EN, HE, markerLabel, markerAsk, retainedNote)

// #393: the private-drafts key record. Its own marker, in each wrap and the salt (letters and digits only, so the server accepts it).
// Only its owner's own answers may hold it: the owner's PUT and GET are the one allowed place. Nobody else's answer, no log line.
const KEY_MARK = `KEYMARK${randomTag()}`
const OWNER_KEY_ANSWERS = ['alice keys PUT', 'alice keys GET']
// The 409 answer (alice keys PUT other key) is checked with the others: it must not echo the wraps.
const keyLeaksIn = scanFor(KEY_MARK)

// Draft marks (docs/plans/draft-marks.md Task 2): every query parameter sent while a mark is written and read, with sealing on.
let markParams = null
let markParamsDone = []
let markId
let savedKind
let clearedId
let ruleId
let ruleCheckBody

/** The restore route calls (#379), after the revision routes. Uses the module's drafts and cookies. */
async function restoreCalls(viewAsCookie) {
  // The restore route (#379). Alice restores revision 1 of each draft (her answer is not scanned for the marker); her stale
  // tag is a 412 with her draft (owner-only, listed in OWNER_ONLY_ANSWERS). Every other caller gets no text: bob 404, the
  // admin's own cookie 404, view-as 403 (a write), an MCP bearer on REST 401. The error answers are scanned.
  for (const draft of [draftEn, draftHe]) {
    await rest('alice REST restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, cookie: aliceCookie })
    await rest('bob REST restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, cookie: bobCookie })
    await rest('admin own cookie: restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, cookie: adminCookie, headers: ADMIN_WEB })
    await rest('admin view-as: restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, cookie: viewAsCookie, headers: ADMIN_WEB })
    await rest('admin bearer token: restore', { method: 'POST', path: `/drafts/${draft.id}/revisions/1/restore`, headers: { authorization: `Bearer ${adminMcp}` } })
  }
  // A later revision of its own (revision 1 is aged first, so no merge), so the current draft differs from revision 1 and the
  // stale tag is a 412. Written through the route: the title is sealed, so it cannot be changed in SQL.
  await db.pg.query("update draft_revisions set created_at = now() - interval '5 minutes' where draft_id = $1", [draftEn.id])
  await rest('alice REST edit title', { method: 'PATCH', path: `/drafts/${draftEn.id}`, cookie: aliceCookie, body: { title: `${EN} English title (edited)` } })
  await rest('error: stale restore (alice REST, owner 412)', { method: 'POST', path: `/drafts/${draftEn.id}/revisions/1/restore`, cookie: aliceCookie, headers: { 'if-match': '"99999"' } })
  await rest('error: restore not found (alice REST)', { method: 'POST', path: `/drafts/${draftEn.id}/revisions/99999/restore`, cookie: aliceCookie })
  for (const [draft, marker, name] of [[draftEn, EN, 'English'], [draftHe, HE, 'Hebrew']]) {
    await rest(`error: restore bad seq (alice REST, ${name} marker in the path)`, { method: 'POST', path: `/drafts/${draft.id}/revisions/${encodeURIComponent(marker)}/restore`, cookie: aliceCookie })
  }
}

/** The three revision tools (#380). Alice reads and restores (her answers are not scanned for the marker); her stale version is an
 * error answer with no text. Every other caller gets no text: bob an error result, the admin's MCP bearer an error result for a
 * draft that is not the admin's, and a view-as caller a refusal. The error answers are scanned with the other errors. */
async function revisionToolCalls() {
  const args = (draft) => [
    ['list_revisions', { id: draft.id }],
    ['get_revision', { id: draft.id, revision: 1 }],
    ['restore_revision', { id: draft.id, revision: 1, version: 1 }]
  ]
  const viewing = { uid: alice.id, gh: '1', login: 'alice', via: 'session', suspended: false, viewAs: { adminUid: admin.id, adminLogin: 'shaked', expiresAt: Date.now() + 60000 } }
  for (const draft of [draftEn, draftHe]) {
    await mcpCall('alice MCP list_revisions', aliceMcp, 'tools/call', { name: 'list_revisions', arguments: { id: draft.id } })
    await mcpCall('alice MCP get_revision', aliceMcp, 'tools/call', { name: 'get_revision', arguments: { id: draft.id, revision: 1, against: 'current' } })
    for (const [name, toolArgs] of args(draft)) {
      await mcpCall(`bob MCP ${name}`, bobMcp, 'tools/call', { name, arguments: toolArgs })
      await mcpCall(`admin bearer MCP ${name}`, adminMcp, 'tools/call', { name, arguments: toolArgs })
      const refused = await callTool(name, toolArgs, { caller: viewing, origin: APP_URL })
      seen.push([`admin view-as MCP ${name}`, `${refused.isError ? 403 : 200}\n${JSON.stringify(refused)}`])
    }
  }
  // A stale version: a 412 as a tool answer, with the version and no draft text.
  await mcpCall('error: stale revision tool (alice MCP)', aliceMcp, 'tools/call', { name: 'restore_revision', arguments: { id: draftEn.id, revision: 1, version: 1 } })
  await mcpCall('alice MCP restore_revision', aliceMcp, 'tools/call', { name: 'restore_revision', arguments: { id: draftHe.id, revision: 1, version: (await db.pg.query('select version from drafts where id = $1', [draftHe.id])).rows[0].version } })
}

/** The key routes (#393): alice stores a record with the marker in each wrap; everyone else gets no wrap. */
async function keyCalls(viewAsCookie) {
  const record = keyRecord(KEY_MARK)
  await rest('alice keys PUT', { method: 'PUT', path: '/keys/me', cookie: aliceCookie, body: record })
  await rest('alice keys GET', { path: '/keys/me', cookie: aliceCookie })
  await rest('bob keys GET', { path: '/keys/me', cookie: bobCookie })
  await rest('admin own cookie: keys GET', { path: '/keys/me', cookie: adminCookie, headers: ADMIN_WEB })
  await rest('admin view-as: keys GET', { path: '/keys/me', cookie: viewAsCookie, headers: ADMIN_WEB })
  await rest('admin view-as: keys PUT', { method: 'PUT', path: '/keys/me', cookie: viewAsCookie, headers: ADMIN_WEB, body: record })
  await rest('admin bearer token: keys GET', { path: '/keys/me', headers: { authorization: `Bearer ${adminMcp}` } })
  // A different public key with the marker in the wraps: the 409 answer must not echo them.
  await rest('alice keys PUT other key (409)', { method: 'PUT', path: '/keys/me', cookie: aliceCookie, body: { ...record, public_key: { ...record.public_key, x: 'C'.repeat(43) } } })
}

let db
let failNextDraftInsert = false
let admin
let alice
let aliceCookie
let bobCookie
let adminCookie
let aliceMcp
let bobMcp
let adminMcp
let draftEn
let draftHe
let staleStatus
let staleBody

function onQuery(text, params) {
  // A failure injected into one MCP tool: the next insert into drafts throws.
  if (failNextDraftInsert && /insert into drafts/i.test(text)) {
    failNextDraftInsert = false
    // A database error can carry values in its message and detail; the markers go there too.
    // A second line that starts with "at" is the case a frame filter must not pass (the logger keeps no message lines).
    const failure = new Error(`${EN} ${HE} injected failure\n    at ${EN} ${HE} injected frame`)
    failure.detail = `${EN} ${HE} failing row`
    throw failure
  }
  if (markParams) markParams.push(JSON.stringify(params, asText))
}

beforeAll(async () => {
  const world = await startLeakScan({ onQuery })
  ;({ db, admin, alice, aliceCookie, bobCookie, adminCookie, adminMcp } = world)
  aliceMcp = await mcpTokenFor(alice, 'xtc_leak_scan_alice')
  bobMcp = await mcpTokenFor(world.bob, 'xtc_leak_scan_bob')

  const post = (id, text, embeddedTweet = null) => ({ id, text, images: [], embeddedTweet })
  const created = await rest('alice REST create', {
    method: 'POST',
    path: '/drafts',
    cookie: aliceCookie,
    body: { title: `${EN} English title`, posts: [post('p1', `${EN} English post`, `https://x.com/${EN.slice(-8)}/status/123`)] }
  })
  draftEn = (await created.json()).draft
  const createdHe = await rest('alice REST create (Hebrew)', {
    method: 'POST',
    path: '/drafts',
    cookie: aliceCookie,
    body: { title: `${HE} כותרת`, posts: [post('h1', `${HE} פוסט`)] }
  })
  draftHe = (await createdHe.json()).draft

  // Alice's MCP tools: create, thread from text, add, update.
  await mcpCall('alice MCP create_draft', aliceMcp, 'tools/call', { name: 'create_draft', arguments: { title: `${EN} MCP`, posts: [{ text: `${EN} MCP post` }] } })
  await mcpCall('alice MCP create_thread_from_text', aliceMcp, 'tools/call', { name: 'create_thread_from_text', arguments: { text: `${HE} שרשור ואז עוד` } })
  await mcpCall('alice MCP add_post', aliceMcp, 'tools/call', { name: 'add_post', arguments: { id: draftEn.id, text: `${EN} added` } })
  await mcpCall('alice MCP update_post', aliceMcp, 'tools/call', { name: 'update_post', arguments: { id: draftHe.id, post_id: 'h1', text: `${HE} changed` } })
  await rest('alice REST share', { method: 'POST', path: `/drafts/${draftEn.id}/share-tokens`, cookie: aliceCookie, body: {} })
  await rest('alice REST export', { path: `/drafts/${draftEn.id}/export?format=text`, cookie: aliceCookie })

  await db.pg.query("insert into feature_flags (name, audience, value) values ('mark_kinds', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
  markParams = []
  const kindAnswer = await rest('alice custom create', { method: 'POST', path: '/mark-kinds', cookie: aliceCookie, body: { label: markerLabel, ask: markerAsk } })
  savedKind = (await kindAnswer.json()).marker.id
  await rest('alice custom list', { path: '/mark-kinds', cookie: aliceCookie })
  const custom = await rest('alice custom apply', { method: 'POST', path: `/drafts/${draftEn.id}/marks`, cookie: aliceCookie, body: { post_id: 'p1', start: 0, end: EN.length, quote: EN, kind: savedKind, note: retainedNote } })
  clearedId = (await custom.json()).mark.id
  await rest('alice custom clear', { method: 'POST', path: `/drafts/${draftEn.id}/marks/resolve`, cookie: aliceCookie, body: { ids: [clearedId] } })
  const mark = await rest('alice REST mark create', { method: 'POST', path: `/drafts/${draftEn.id}/marks`, cookie: aliceCookie, body: { post_id: 'p1', start: 0, end: EN.length, quote: EN, kind: 'note', note: `${HE} הערה` } })
  markId = (await mark.json()).mark.id
  await rest('alice REST mark change', { method: 'PATCH', path: `/drafts/${draftEn.id}/marks/${markId}`, cookie: aliceCookie, body: { note: `${EN} changed` } })
  await rest('alice REST marks list', { path: `/drafts/${draftEn.id}/marks`, cookie: aliceCookie })
  // Writing rules (#1053 Task 3): a new rule and a changed default, with the markers in the title, the words and an example.
  await db.pg.query("insert into feature_flags (name, audience, value) values ('writing_rules', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
  const ruleBody = { save: [
    { title: `${EN} rule`, category: 'vocabulary', check_type: 'deterministic', config: { matcher: 'banned_words', words: [HE] }, examples: [{ expect: 'fail', posts: [`${HE} example`] }] },
    { id: 'default:voice', config: { question: `${HE} question ${EN}` } }
  ] }
  const rules = await rest('alice REST rules change', { method: 'PATCH', path: '/writing-rules', cookie: aliceCookie, body: ruleBody })
  ruleId = (await rules.json()).saved[0].id
  await rest('alice REST rules list', { path: '/writing-rules?examples=1', cookie: aliceCookie })
  // Task 4: an answer that quotes the draft, a check of loose text, and a rule test.
  const check = { version: 1, verdicts: [{ rule_id: 'default:clarity', rule_version: 1, result: 'fail', failures: [{ post_id: 'p1', evidence: EN, feedback: `${HE} feedback` }] }] }
  const { version } = await (await rest('alice REST rules check', { path: `/drafts/${draftEn.id}/rule-check`, cookie: aliceCookie })).json()
  await rest('alice REST rules answer', { method: 'POST', path: `/drafts/${draftEn.id}/rule-check/verdicts`, cookie: aliceCookie, body: { ...check, version } })
  await rest('alice REST rules check text', { method: 'POST', path: '/writing-rules/check', cookie: aliceCookie, body: { posts: [`${EN} ${HE}`] } })
  await rest('alice REST rules test', { method: 'POST', path: '/writing-rules/test', cookie: aliceCookie, body: { ids: [ruleId] } })
  ruleCheckBody = check
  markParamsDone = markParams
  markParams = null

  // Errors that happen: bad JSON, a stale If-Match, an injected MCP failure. Every answer is checked below,
  // except the owner's own stale-save answer, which is checked on its own.
  seen.push([
    'error: bad JSON (alice REST)',
    await answerOf(await route(apiRequest('/api/drafts', { method: 'POST', cookie: aliceCookie, headers: { 'content-type': 'application/json' }, body: `{"title":"${EN}" ` })))
  ])
  const stale = await route(apiRequest(`/api/drafts/${draftEn.id}`, { method: 'PATCH', cookie: aliceCookie, headers: { 'if-match': '"99999"' }, body: { title: `${EN} stale` } }))
  staleStatus = stale.status
  staleBody = await stale.clone().json()
  seen.push([OWNER_ONLY_ANSWERS[0], await answerOf(stale)])
  failNextDraftInsert = true
  await mcpCall('error: injected MCP failure (alice create_draft)', aliceMcp, 'tools/call', {
    name: 'create_draft',
    arguments: { title: `${EN} boom`, posts: [{ text: `${HE} boom` }] }
  })
  expect(failNextDraftInsert, 'the injected failure was used').toBe(false)

  // User B: every answer B gets about alice's drafts, over REST and MCP. Including a stale PATCH: B gets a 404, never a 412.
  await rest('bob REST get', { path: `/drafts/${draftEn.id}`, cookie: bobCookie })
  await rest('bob REST export', { path: `/drafts/${draftEn.id}/export?format=text`, cookie: bobCookie })
  await rest('bob REST patch', { method: 'PATCH', path: `/drafts/${draftHe.id}`, cookie: bobCookie, body: { title: `${HE} bob` } })
  await rest('bob REST stale patch', { method: 'PATCH', path: `/drafts/${draftEn.id}`, cookie: bobCookie, headers: { 'if-match': '"99999"' }, body: { title: `${EN} bob` } })
  await rest('bob REST share', { method: 'POST', path: `/drafts/${draftEn.id}/share-tokens`, cookie: bobCookie, body: {} })
  await mcpCall('bob MCP get_draft', bobMcp, 'tools/call', { name: 'get_draft', arguments: { id: draftEn.id } })
  await mcpCall('bob MCP update_post', bobMcp, 'tools/call', { name: 'update_post', arguments: { id: draftHe.id, post_id: 'h1', text: `${EN} bob` } })
  await mcpCall('bob MCP export_draft', bobMcp, 'tools/call', { name: 'export_draft', arguments: { id: draftEn.id } })
  await rest('bob own rules list', { path: '/writing-rules?examples=1', cookie: bobCookie })
  await rest('bob REST rule check', { path: `/drafts/${draftEn.id}/rule-check`, cookie: bobCookie })
  await rest('bob REST rule answer', { method: 'POST', path: `/drafts/${draftEn.id}/rule-check/verdicts`, cookie: bobCookie, body: ruleCheckBody })
  await rest('bob REST rule test', { method: 'POST', path: '/writing-rules/test', cookie: bobCookie, body: { ids: [ruleId] } })
  await rest('bob REST rule change', { method: 'PATCH', path: '/writing-rules', cookie: bobCookie, body: { save: [{ id: ruleId, enabled: false }] } })
  await rest('bob REST rule delete', { method: 'PATCH', path: '/writing-rules', cookie: bobCookie, body: { delete: [ruleId] } })
  await rest('error: bad rule (alice REST)', { method: 'PATCH', path: '/writing-rules', cookie: aliceCookie, body: { save: [{ id: ruleId, category: `${EN} ${HE} a category that is far too long to be saved` }] } })
  await rest('bob REST marks list', { path: `/drafts/${draftEn.id}/marks`, cookie: bobCookie })
  await rest('bob REST mark create', { method: 'POST', path: `/drafts/${draftEn.id}/marks`, cookie: bobCookie, body: { post_id: 'p1', start: 0, end: EN.length, quote: EN, kind: 'hebrew' } })
  await rest('bob REST mark change', { method: 'PATCH', path: `/drafts/${draftEn.id}/marks/${markId}`, cookie: bobCookie, body: { note: `${HE} bob` } })
  await rest('bob REST marks resolve', { method: 'POST', path: `/drafts/${draftEn.id}/marks/resolve`, cookie: bobCookie, body: { ids: [markId] } })

  // Admin "view as": start (website only), the list under view-as (both halves of the published filter), one draft
  // (refused by design), and a stale PATCH under view-as. Only the owner's own request gets a 412.
  const viewAsCookie = await startViewAs(world)
  await rest('bob own custom list', { path: '/mark-kinds', cookie: bobCookie })
  await rest('bob own custom scan', { path: '/mark-kinds/suggest', method: 'POST', cookie: bobCookie, body: {} })
  await rest('bob custom edit', { method: 'PATCH', path: `/mark-kinds/${savedKind}`, cookie: bobCookie, body: { label: 'Other user' } })
  await rest('admin own cookie: custom list', { path: '/mark-kinds', cookie: adminCookie, headers: ADMIN_WEB })
  await rest('admin view-as: custom list', { path: '/mark-kinds', cookie: viewAsCookie, headers: ADMIN_WEB })
  await rest('admin view-as: custom scan', { method: 'POST', path: '/mark-kinds/suggest', cookie: viewAsCookie, headers: ADMIN_WEB, body: {} })
  for (const published of ['false', 'true']) {
    await rest(`admin REST GET /drafts (view as, published=${published})`, { path: `/drafts?published=${published}`, cookie: viewAsCookie, headers: ADMIN_WEB })
  }
  await rest('admin view-as: one draft', { path: `/drafts/${draftEn.id}`, cookie: viewAsCookie, headers: ADMIN_WEB })
  // #385: the outline answers counts with no preview (200); the export is refused (403).
  for (const draft of [draftEn, draftHe]) {
    await rest('admin view-as: outline', { path: `/drafts/${draft.id}/outline`, cookie: viewAsCookie, headers: ADMIN_WEB })
    await rest('admin view-as: export', { path: `/drafts/${draft.id}/export?format=text`, cookie: viewAsCookie, headers: ADMIN_WEB })
  }
  await rest('admin view-as: rules list', { path: '/writing-rules?examples=1', cookie: viewAsCookie, headers: ADMIN_WEB })
  await rest('admin view-as: rules check', { path: `/drafts/${draftEn.id}/rule-check`, cookie: viewAsCookie, headers: ADMIN_WEB })
  await rest('admin own cookie: rules check', { path: `/drafts/${draftEn.id}/rule-check`, cookie: adminCookie, headers: ADMIN_WEB })
  await rest('admin own cookie: rules list', { path: '/writing-rules?examples=1', cookie: adminCookie, headers: ADMIN_WEB })
  await rest('admin view-as: marks list', { path: `/drafts/${draftEn.id}/marks`, cookie: viewAsCookie, headers: ADMIN_WEB })
  await rest('admin own cookie: marks list', { path: `/drafts/${draftEn.id}/marks`, cookie: adminCookie, headers: ADMIN_WEB })
  await rest('admin view-as: stale patch', { method: 'PATCH', path: `/drafts/${draftEn.id}`, cookie: viewAsCookie, headers: { ...ADMIN_WEB, 'if-match': '"99999"' }, body: { title: `${EN} viewed` } })

  // The revision routes (#378): alice reads her own history (owner answers, not scanned for the marker). Every other caller
  // gets no text: bob 404, the admin's own cookie 404, view-as 403, an MCP bearer on REST 401. The error answers (404 and a
  // 400 that carries the marker in `against`) are scanned with the other errors.
  for (const draft of [draftEn, draftHe]) {
    await rest('alice REST revisions list', { path: `/drafts/${draft.id}/revisions`, cookie: aliceCookie })
    await rest('alice REST revision read', { path: `/drafts/${draft.id}/revisions/1`, cookie: aliceCookie })
    await rest('alice REST revision read against current', { path: `/drafts/${draft.id}/revisions/1?against=current`, cookie: aliceCookie })
    await rest('bob REST revisions list', { path: `/drafts/${draft.id}/revisions`, cookie: bobCookie })
    await rest('bob REST revision read', { path: `/drafts/${draft.id}/revisions/1`, cookie: bobCookie })
    await rest('bob REST revision read against current', { path: `/drafts/${draft.id}/revisions/1?against=current`, cookie: bobCookie })
    await rest('admin own cookie: revisions list', { path: `/drafts/${draft.id}/revisions`, cookie: adminCookie, headers: ADMIN_WEB })
    await rest('admin own cookie: revision read', { path: `/drafts/${draft.id}/revisions/1`, cookie: adminCookie, headers: ADMIN_WEB })
    await rest('admin view-as: revisions list', { path: `/drafts/${draft.id}/revisions`, cookie: viewAsCookie, headers: ADMIN_WEB })
    await rest('admin view-as: revision read', { path: `/drafts/${draft.id}/revisions/1?against=current`, cookie: viewAsCookie, headers: ADMIN_WEB })
    await rest('admin bearer token: revisions list', { path: `/drafts/${draft.id}/revisions`, headers: { authorization: `Bearer ${adminMcp}` } })
    await rest('admin bearer token: revision read', { path: `/drafts/${draft.id}/revisions/1`, headers: { authorization: `Bearer ${adminMcp}` } })
  }
  await rest('error: revision not found (alice REST)', { path: `/drafts/${draftEn.id}/revisions/99999`, cookie: aliceCookie })
  for (const [draft, marker, name] of [[draftEn, EN, 'English'], [draftHe, HE, 'Hebrew']]) {
    await rest(`error: revision bad against (alice REST, ${name} marker in the query)`, { path: `/drafts/${draft.id}/revisions/1?against=${encodeURIComponent(marker)}`, cookie: aliceCookie })
  }
  await rest('error: revision bad limit (alice REST, marker in the query)', { path: `/drafts/${draftEn.id}/revisions?limit=${encodeURIComponent(HE)}`, cookie: aliceCookie })

  await restoreCalls(viewAsCookie)
  await keyCalls(viewAsCookie)
  await revisionToolCalls()
  await adminSweep(world)
}, 20000)

afterAll(stopLeakScan)

describe('plaintext leak scan (issue #384)', () => {
  it('no captured console.log, warn or error line holds a piece of a marker', () => {
    expect(captured.length).toBeGreaterThan(0)
    expect(captured.filter(isPosthogReport).length, 'the reports to PostHog are scanned too').toBeGreaterThan(0)
    expect(leaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
  })

  it('no answer user B gets holds a piece of a marker', () => {
    const bobAnswers = seen.filter(([where]) => where.startsWith('bob '))
    expect(bobAnswers.length).toBeGreaterThan(0)
    expect(leaksIn(bobAnswers)).toEqual([])
  })

  it('user B gets 404 on every REST draft call, and an error result on every MCP call (not an empty success)', () => {
    const rests = seen.filter(([where]) => where.startsWith('bob REST '))
    expect(rests.length).toBeGreaterThan(0)
    expect(rests.map(([where, text]) => [where, statusOf(text)])).toEqual(rests.map(([where]) => [where, 404]))
    const mcps = seen.filter(([where]) => where.startsWith('bob MCP '))
    expect(mcps.length).toBeGreaterThan(0)
    for (const [where, text] of mcps) expect(text, where).toContain('"isError":true')
  })

  it('no error answer holds a piece of a marker, except the owner-only stale-save answer', () => {
    const errors = seen.filter(([where]) => where.startsWith('error:') && !OWNER_ONLY_ANSWERS.includes(where))
    expect(errors).toHaveLength(11)
    expect(leaksIn(errors)).toEqual([])
  })

  it('the stale-save answer is a 412 with the owner\'s draft, and no other caller gets a 412 with a draft', () => {
    expect(staleStatus).toBe(412)
    expect(staleBody.draft.id).toBe(draftEn.id)
    const others = seen.filter(([where]) => where === 'bob REST stale patch' || where === 'admin view-as: stale patch')
    expect(others).toHaveLength(2)
    for (const [where, text] of others) expect(statusOf(text), where).not.toBe(412)
    expect(leaksIn(others)).toEqual([])
  })

  it('the writing rules routes answer the owner, and nobody else gets the text; the rows and the statements hold it sealed (#1053 Task 3)', async () => {
    const status = (prefix) => seen.filter(([name]) => name.startsWith(prefix)).map(([, answer]) => Number(statusOf(answer)))
    expect(status('alice REST rules')).toEqual([200, 200, 200, 200, 200, 200])
    expect([...status('bob own rules list'), ...status('bob REST rule'), ...status('admin own cookie: rules'), ...status('admin view-as: rules'), ...status('error: bad rule')]).toEqual([200, 404, 404, 404, 404, 404, 404, 200, 403, 403, 400])
    expect(leaksIn(seen.filter(([name]) => name === 'alice REST rules list'))).not.toEqual([])
    const { rows } = await db.pg.query('select body from writing_rules')
    expect(rows).toHaveLength(2)
    const { rows: answers } = await db.pg.query('select body from draft_rule_verdicts')
    expect(answers).toHaveLength(1)
    expect([...rows, ...answers].every((row) => looksSealed(row.body))).toBe(true)
  })

  it('the marks routes answer the owner (201, 200, 200) and everyone else with no text: bob 404, the admin\'s own cookie 404, view-as 403 (docs/plans/draft-marks.md I3, I6)', () => {
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('alice REST mark')).toEqual([201, 200, 200]) // create, change, list
    expect(status('bob REST mark')).toEqual([404, 404, 404, 404])
    expect(status('admin own cookie: marks')).toEqual([404])
    expect(status('admin view-as: marks')).toEqual([403])
    const others = seen.filter(([where]) => /^(bob REST mark|admin view-as: marks|admin own cookie: marks)/.test(where))
    expect(others).toHaveLength(6)
    expect(leaksIn(others)).toEqual([])
  })

  it('seals the marker definition and the retained note and isolates them from other accounts and view-as', async () => {
    const custom = seen.filter(([name]) => name.includes('custom '))
    const owner = custom.filter(([name]) => name.startsWith('alice '))
    expect(owner.map(([, answer]) => statusOf(answer))).toEqual([201, 200, 201, 200])
    expect(owner[1][1]).toContain(markerLabel)
    expect(owner[1][1]).toContain(markerAsk)
    expect(owner[2][1]).toContain(retainedNote)
    const others = custom.filter(([name]) => !name.startsWith('alice '))
    expect(others.map(([, answer]) => statusOf(answer))).toEqual([200, 200, 404, 200, 403, 403])
    expect(leaksIn(others)).toEqual([])
    const { rows: kinds } = await db.pg.query('select body from custom_mark_kinds where id = $1', [savedKind.slice('custom:'.length)])
    const { rows: history } = await db.pg.query('select note, quote_check from mark_history where id = $1', [clearedId])
    expect(kinds).toHaveLength(1)
    expect(history).toHaveLength(1)
    expect(looksSealed(kinds[0].body)).toBe(true)
    expect(looksSealed(history[0].note)).toBe(true)
    expect(looksSealed(history[0].quote_check)).toBe(true)
  })

  it('the mark is stored sealed and reads back plain to its owner (a control), and no query parameter of the mark calls holds a piece of a marker', async () => {
    const { rows } = await db.pg.query('select quote, note from draft_marks where id = $1', [markId])
    expect(rows).toHaveLength(1)
    expect(looksSealed(rows[0].quote)).toBe(true)
    expect(looksSealed(rows[0].note)).toBe(true)
    const own = seen.find(([where]) => where === 'alice REST marks list')[1]
    expect(own).toContain(EN) // a control: the owner reads the quote and the changed note in plain text
    expect(own).not.toContain('xenc1:')
    expect(markParamsDone.length).toBeGreaterThan(5)
    expect(leaksIn(markParamsDone.map((text, index) => [`mark query parameters ${index}`, text]))).toEqual([])
  })

  it('the revision routes answer the owner with 200 and everyone else with no text (#378)', () => {
    const own = seen.filter(([where]) => where.startsWith('alice REST revision'))
    expect(own).toHaveLength(6)
    expect(own.map(([where, text]) => [where, statusOf(text)]).filter(([, status]) => status !== 200)).toEqual([])
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('admin own cookie: revision')).toEqual([404, 404, 404, 404])
    expect(status('admin view-as: revision')).toEqual([403, 403, 403, 403])
    expect(status('admin bearer token: revision')).toEqual([401, 401, 401, 401])
    expect(status('error: revision')).toEqual([404, 400, 400, 400])
  })

  it('view-as answers the outline with counts (200) and refuses the export (403) (#385)', () => {
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('admin view-as: outline')).toEqual([200, 200])
    expect(status('admin view-as: export')).toEqual([403, 403])
  })

  it('the restore route answers the owner with 200 (412 for a stale tag) and everyone else with no text (#379)', () => {
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('alice REST restore')).toEqual([200, 200])
    expect(status('error: stale restore')).toEqual([412])
    expect(status('bob REST restore')).toEqual([404, 404])
    expect(status('admin own cookie: restore')).toEqual([404, 404])
    expect(status('admin view-as: restore')).toEqual([403, 403])
    expect(status('admin bearer token: restore')).toEqual([401, 401])
    expect(status('error: restore not found')).toEqual([404])
    expect(status('error: restore bad seq')).toEqual([404, 404])
  })

  it('the revision tools answer the owner and give everyone else an error with no text (#380)', () => {
    const mcps = (prefix) => seen.filter(([where]) => where.startsWith(prefix))
    expect(mcps('alice MCP list_revisions')).toHaveLength(2)
    for (const [where, text] of mcps('alice MCP ')) if (!where.includes('restore')) expect(text, where).not.toContain('"isError":true')
    for (const prefix of ['bob MCP list_revisions', 'bob MCP get_revision', 'bob MCP restore_revision', 'admin bearer MCP ', 'admin view-as MCP ']) {
      const answers = mcps(prefix)
      expect(answers.length, prefix).toBeGreaterThan(0)
      for (const [where, text] of answers) expect(text, where).toContain('"isError":true')
    }
    expect(mcps('error: stale revision tool (alice MCP)')[0][1]).toContain('"isError":true')
  })

  it('no admin answer holds a piece of a marker: REST, MCP and "view as"', () => {
    const adminAnswers = seen.filter(([where]) => where.startsWith('admin'))
    expect(adminAnswers.length).toBeGreaterThan(0)
    expect(leaksIn(adminAnswers)).toEqual([])
  })

  it('admin reads answer 200, so the scan reads real answers (view-as list included)', () => {
    const reads = seen.filter(([where]) => where.startsWith('admin REST GET '))
    expect(reads.length).toBeGreaterThan(0)
    expect(reads.map(([where, text]) => [where, statusOf(text)]).filter(([, status]) => status !== 200)).toEqual([])
  })

  it('the calls cover every admin route the router has, and every admin tool', () => {
    expect(adminKeys.length).toBeGreaterThan(0)
    expect([...hits].sort()).toEqual(expect.arrayContaining([...adminKeys].sort()))
    const called = new Set(seen.filter(([where]) => where.startsWith('admin MCP ')).map(([where]) => where.slice('admin MCP '.length)))
    expect([...called].sort()).toEqual(ADMIN_TOOLS.map((tool) => tool.name).sort())
  })

  it('each admin POST reached its handler: a validation or not-found answer from the handler, not the router', () => {
    const answer = (where) => seen.find(([w]) => w.startsWith('admin REST POST ') && w.endsWith(where))?.[1] ?? ''
    expect(answer('/suspend')).toContain('confirm_login')
    expect(answer('/delete')).toContain('User not found')
    expect(answer('/admin/flags')).toContain('name must be one of')
    expect(answer('/admin/flags')).not.toContain('"Not found"')
  })

  it('alice\'s drafts hold both markers sealed with the server key: they open to the markers (a control: the text is there)', async () => {
    const { rows } = await db.pg.query('select * from drafts where user_id = $1 and not locked', [alice.id])
    expect(rows.length).toBeGreaterThan(1)
    for (const row of rows) {
      expect(looksSealed(row.title), row.id).toBe(true)
      for (const post of row.posts) expect(looksSealed(post.text), row.id).toBe(true)
    }
    const opened = JSON.stringify(await Promise.all(rows.map((row) => openDraft({ uid: alice.id }, row))))
    expect(opened).toContain(EN)
    expect(opened).toContain(HE)
  })

  it('the revision tables hold the sealed values the trigger copied: every title and post text of alice\'s plain drafts is sealed (#375)', async () => {
    const { rows } = await db.pg.query('select r.title from draft_revisions r join drafts d on d.id = r.draft_id where d.user_id = $1 and not d.locked and r.title is not null', [alice.id])
    const { rows: bodies } = await db.pg.query('select v.body from draft_post_versions v join drafts d on d.id = v.draft_id where d.user_id = $1 and not d.locked and v.body is not null', [alice.id])
    expect(rows.length).toBeGreaterThan(0)
    expect(bodies.length).toBeGreaterThan(0)
    for (const row of rows) expect(looksSealed(row.title)).toBe(true)
    for (const { body } of bodies) expect(looksSealed(body.text)).toBe(true)
  })

  it('no log line, error answer or admin answer holds a sealed `xenc1:` value (H13b)', () => {
    const answers = seen.filter(([where]) => where.startsWith('error:') || where.startsWith('admin'))
    expect(answers.length).toBeGreaterThan(10)
    expect(answers.filter(([, text]) => text.includes('xenc1:')).map(([where]) => where)).toEqual([])
    expect(captured.filter((line) => line.includes('xenc1:'))).toEqual([])
  })

  it('no table holds a piece of a marker, the draft and revision tables included (H13b)', async () => {
    expect(leaksIn(await tableTexts())).toEqual([])
  })

  it('the scan fails when a marker is logged (a fake console.error, then removed from the captured lines)', () => {
    console.error(`fake log line ${EN}`)
    const line = captured.at(-1)
    expect(leaksIn([['console line (fake)', line]])).not.toEqual([])
    captured.splice(captured.indexOf(line), 1)
    expect(leaksIn(captured.map((text, index) => [`console line ${index}`, text]))).toEqual([])
  })

  it('the key record (#393): only the owner\'s own PUT and GET hold a piece of the key marker; no other answer and no log line does', () => {
    const owner = seen.filter(([where]) => OWNER_KEY_ANSWERS.includes(where))
    expect(owner).toHaveLength(2)
    expect(owner.map(([, text]) => statusOf(text))).toEqual([201, 200])
    expect(keyLeaksIn(owner).length).toBeGreaterThan(0) // a control: the scan sees the marker where it belongs
    const others = seen.filter(([where]) => !OWNER_KEY_ANSWERS.includes(where))
    expect(others.length).toBeGreaterThan(40)
    expect(keyLeaksIn(others)).toEqual([])
    expect(keyLeaksIn(captured.map((line, index) => [`console line ${index}`, line]))).toEqual([])
  })

  it('the key routes answer everyone but the owner with no record (#393)', () => {
    const status = (prefix) => seen.filter(([where]) => where.startsWith(prefix)).map(([, text]) => statusOf(text))
    expect(status('bob keys GET')).toEqual([404])
    expect(status('admin own cookie: keys GET')).toEqual([404])
    expect(status('admin view-as: keys')).toEqual([403, 403])
    expect(status('admin bearer token: keys GET')).toEqual([401])
    expect(status('alice keys PUT other key')).toEqual([409])
  })

  it('the key table holds the key marker (a control), and no other table does', async () => {
    const { rows } = await db.pg.query('select * from user_keys')
    expect(keyLeaksIn([['table user_keys', JSON.stringify(rows)]]).length).toBeGreaterThan(0)
    expect(keyLeaksIn((await tableTexts()).filter(([where]) => where !== 'table user_keys'))).toEqual([])
  })
})
