// @vitest-environment node
// #1053 Task 4: checking a draft against the writing rules, storing a judge's answers, and testing rules on their examples.
// Real route(), real SQL (PGlite). The setup is the lock-draft one: the owner has a user key, so a draft can be locked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { SEALED_RE } from '../../server/data-crypto.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { runAs } from '../../server/caller-context.js'
import { defaultRules } from '../../src/utils/writingRules/defaults.js'
import { call, carol, carolCookie, carolToken, db, lockUpload, useLockDraftSetup } from './helpers/lock-draft.js'

useLockDraftSetup()

const TEXT = 'This is a game changer 👩‍💻 for us'
const HEBREW = 'שלום עולם, זה טקסט בעברית'
const POSTS = () => [
  { id: 'p1', text: TEXT, images: [], embeddedTweet: null },
  { id: 'p2', text: HEBREW, images: [], embeddedTweet: null }
]
const QUESTIONS = defaultRules().filter((rule) => rule.check_type === 'llm_eval').map((rule) => rule.id)

let draft

const setFlag = (name, audience, value) =>
  db.pg.query('insert into feature_flags (name, audience, value) values ($1, $2, $3) on conflict (name) do update set audience = excluded.audience, value = excluded.value', [name, audience, value])

beforeEach(async () => {
  await setFlag('writing_rules', 'all', 'on')
  draft = await db.insertDraft(carol.id, { title: 'Check', posts: POSTS() })
})

const send = async (path, options) => {
  const res = await call(path, options)
  return { status: res.status, ...(await res.json()) }
}
const read = (options, id = draft.id) => send(`/drafts/${id}/rule-check`, options)
const judge = (verdicts, { id = draft.id, version = 1, ...options } = {}) => send(`/drafts/${id}/rule-check/verdicts`, { method: 'POST', body: { version, verdicts }, ...options })
const test = (body, options) => send('/writing-rules/test', { method: 'POST', body, ...options })
const change = (body) => send('/writing-rules', { method: 'PATCH', body })
const make = async (rule) => (await change({ save: [{ title: 'Mine', category: 'voice', check_type: 'llm_eval', config: { question: 'Is it short?' }, ...rule }] })).saved[0]
const edit = (body, id = draft.id) => send(`/drafts/${id}`, { method: 'PATCH', body })
const rows = async () => (await db.pg.query('select * from draft_rule_verdicts order by rule_ref, judge')).rows
const answersOf = (check, id) => check.questions.find((one) => one.rule_id === id).answers

const pass = (id, version = 1) => ({ rule_id: id, rule_version: version, result: 'pass' })
const fail = (id, failure = {}, version = 1) => ({ rule_id: id, rule_version: version, result: 'fail', failures: [{ post_id: 'p1', evidence: 'game changer', feedback: 'Say what it does.', ...failure }] })

describe('reading a check', () => {
  it('gives the findings of the app, and the open questions with the version of each rule', async () => {
    const words = await make({ title: 'No hype', check_type: 'deterministic', severity: 'error', config: { matcher: 'banned_words', words: ['game changer', 'עולם'] } })
    const check = await read()
    expect(check).toMatchObject({ status: 200, draft_id: draft.id, version: 1, counts: { errors: 2, warnings: 0 }, truncated: false, unfinished: [], unanswered: QUESTIONS })
    expect(check.findings.map((one) => [one.rule_id, one.post_id, one.post_index, one.start, one.match])).toEqual([
      [words.id, 'p1', 1, TEXT.indexOf('game'), 'game changer'], [words.id, 'p2', 2, HEBREW.indexOf('עולם'), 'עולם']
    ])
    expect(check.questions.map((one) => one.rule_id)).toEqual(QUESTIONS)
    expect(check.questions[1]).toMatchObject({ rule_id: 'default:voice', rule_version: 1, post_ids: ['p1', 'p2'], answers: [] })
    expect(check.questions[2]).toMatchObject({ rule_id: 'default:thread_structure', post_ids: null })
  })

  it('uses only the rules of the preset the draft is attached to, the default one until it is set, and names the presets', async () => {
    expect(await read()).toMatchObject({ preset: 'Default' })
    expect((await read()).presets).toBeUndefined()
    const words = await make({ check_type: 'deterministic', presets: ['X Hebrew'], config: { matcher: 'banned_words', words: ['game changer'] } })
    const asked = await make({ presets: ['X Hebrew', 'LinkedIn'] })
    expect(await read()).toMatchObject({ status: 200, findings: [], preset: 'Default', presets: ['Default', 'X Hebrew', 'LinkedIn'], unanswered: QUESTIONS })
    // Named for one check, the draft stays where it is.
    const hebrew = await send(`/drafts/${draft.id}/rule-check?preset=x%20hebrew`)
    expect(hebrew).toMatchObject({ status: 200, preset: 'X Hebrew', findings: [{ rule_id: words.id }], unanswered: [asked.id], presets: ['Default', 'X Hebrew', 'LinkedIn'] })
    expect(await read()).toMatchObject({ preset: 'Default' })
    // An answer to a rule of a preset is a question of the check only with that preset.
    const body = { version: 1, verdicts: [pass(asked.id)] }
    expect((await send(`/drafts/${draft.id}/rule-check/verdicts`, { method: 'POST', body })).status).toBe(409)
    expect(await send(`/drafts/${draft.id}/rule-check/verdicts`, { method: 'POST', body: { ...body, preset: 'LinkedIn' } })).toMatchObject({ status: 200, preset: 'LinkedIn', findings: [], unanswered: [] })
    expect(await send(`/drafts/${draft.id}/rule-check?preset=Blog`)).toMatchObject({ status: 400, code: 'unknown_preset' })
    expect(await send(`/drafts/${draft.id}/rule-check/judge`, { method: 'POST', body: { version: 1, preset: 'Blog' } })).toMatchObject({ status: 400, code: 'unknown_preset' })
    expect(await send('/writing-rules/check', { method: 'POST', body: { posts: [TEXT] } })).toMatchObject({ findings: [], preset: 'Default', presets: ['Default', 'X Hebrew', 'LinkedIn'] })
    expect(await send('/writing-rules/check', { method: 'POST', body: { posts: [TEXT], preset: 'X Hebrew' } })).toMatchObject({ findings: [{ rule_id: words.id }], preset: 'X Hebrew' })
  })

  it('attaches a draft to a preset: every check after it uses its rules, until the preset is deleted', async () => {
    const words = await make({ check_type: 'deterministic', presets: ['X Hebrew'], config: { matcher: 'banned_words', words: ['game changer'] } })
    const attach = (preset, id = draft.id) => send(`/drafts/${id}/rule-check/preset`, { method: 'PUT', body: { preset } })
    expect(await send(`/drafts/${draft.id}/rule-check/preset`)).toEqual({ status: 200, draft_id: draft.id, preset: 'Default', presets: ['Default', 'X Hebrew'] })
    expect(await attach('x hebrew')).toEqual({ status: 200, draft_id: draft.id, preset: 'X Hebrew' })
    expect(await read()).toMatchObject({ version: 1, preset: 'X Hebrew', findings: [{ rule_id: words.id }], unanswered: [] })
    expect(await send(`/drafts/${draft.id}/rule-check/preset`)).toMatchObject({ preset: 'X Hebrew' })
    // The answers go to the rules of the draft's preset, with no name sent.
    expect((await send(`/drafts/${draft.id}/rule-check/verdicts`, { method: 'POST', body: { version: 1, verdicts: [pass('default:voice')] } })).status).toBe(409)
    // A new name keeps the draft; the default preset takes it back by name, and when its preset is deleted.
    await send('/writing-rules', { method: 'PATCH', body: { presets: { save: [{ name: 'X עברית', from: 'X Hebrew' }] } } })
    expect(await read()).toMatchObject({ preset: 'X עברית', findings: [{ rule_id: words.id }] })
    expect(await attach('Default')).toMatchObject({ status: 200, preset: 'Default' })
    expect(await read()).toMatchObject({ preset: 'Default', findings: [] })
    await attach('X עברית')
    await send('/writing-rules', { method: 'PATCH', body: { presets: { delete: ['X עברית'] } } })
    expect(await read()).toMatchObject({ preset: 'Default', findings: [{ rule_id: words.id }] })
    // A name that only a rule from before the list of presets has: attaching keeps it, and the copy of a draft keeps its preset.
    await db.pg.query("delete from writing_rules where default_key = '@presets'")
    await db.pg.query("update writing_rules set body = replace(body, '\"presets\":[]', '\"presets\":[\"Old one\"]') where id = $1", [words.id])
    expect(await attach('old ONE')).toMatchObject({ status: 200, preset: 'Old one' })
    expect(await read()).toMatchObject({ preset: 'Old one', presets: ['Default', 'Old one'], findings: [{ rule_id: words.id }] })
    const copy = await send(`/drafts/${draft.id}/duplicate`, { method: 'POST' })
    expect(await send(`/drafts/${copy.draft?.id ?? copy.id}/rule-check/preset`)).toMatchObject({ preset: 'Old one' })
    expect(await attach('Blog')).toMatchObject({ status: 400, code: 'unknown_preset' })
    expect(await attach(undefined)).toMatchObject({ status: 400 })
    expect((await attach('Default', '00000000-0000-4000-8000-000000000000')).status).toBe(404)
  })

  it('reports open marks only while marks are on', async () => {
    await db.pg.query("insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote) values ($1, $2, 'p2', 'hebrew', 0, 4, $3)", [draft.id, carol.id, HEBREW.slice(0, 4)])
    await setFlag('marks', 'all', 'on')
    expect((await read()).findings).toMatchObject([{ rule_id: 'default:open_marks', post_id: 'p2', start: 0, end: 4, match: 'שלום' }])
    await setFlag('marks', 'none', 'off')
    expect((await read()).findings).toEqual([])
  })

  it('refuses the flag off (403), a locked draft (409), and a draft of another user or with a wrong id (404), for reading and for answering', async () => {
    const bob = await db.insertUser({ github_id: 9, login: 'bob' })
    const cookie = await db.cookieFor(bob)
    const both = async (options, id) => [await read(options, id), await judge([pass('default:voice')], { ...options, id })].map((one) => [one.status, one.code])
    expect(await both({ cookie })).toEqual([[404, undefined], [404, undefined]])
    expect(await both({}, 'nope')).toEqual([[404, undefined], [404, undefined]])
    await setFlag('writing_rules', 'all', 'off')
    expect(await both({})).toEqual([[403, 'writing_rules_off'], [403, 'writing_rules_off']])
    // Admin only: the CI account of the deployed smoke test gets this flag too, another account does not, and "none" is for nobody.
    const ci = await db.insertUser({ github_id: -1, login: 'ci-smoke' })
    const mine = async (user) => (await send('/writing-rules', { cookie: await db.cookieFor(user) })).status
    await setFlag('writing_rules', 'admin', 'on')
    expect([await mine(ci), await mine(bob)]).toEqual([200, 403])
    await setFlag('writing_rules', 'admin', 'off')
    expect(await mine(ci)).toBe(403)
    await setFlag('writing_rules', 'none', 'on')
    expect(await mine(ci)).toBe(403)
    for (const path of ['test', 'check']) expect(await send(`/writing-rules/${path}`, { method: 'POST', body: path === 'check' ? { posts: ['a'] } : {} })).toMatchObject({ status: 403, code: 'writing_rules_off' })
    await setFlag('writing_rules', 'all', 'on')
    const upload = await lockUpload(draft.id)
    expect((await call(`/drafts/${draft.id}/lock`, { method: 'POST', body: upload.body, headers: { 'if-match': '"1"' } })).status).toBe(200)
    expect(await both({})).toEqual([[409, 'locked'], [409, 'locked']])
    expect(await rows()).toEqual([])
  })
})

describe('answering the questions', () => {
  it('stores the answers, says how each post did, and leaves only the rest unanswered', async () => {
    const written = await judge([fail('default:voice'), pass('default:thread_structure'), { rule_id: 'default:source_fidelity', rule_version: 1, result: 'not_applicable' }])
    expect(written.status).toBe(200)
    expect(answersOf(written, 'default:voice')).toEqual([{
      judge: 'web', rule_version: 1, status: 'current', result: 'fail', answered_at: expect.stringMatching(/Z$/),
      failures: [{ post_id: 'p1', evidence: 'game changer', feedback: 'Say what it does.' }],
      posts: [{ post_id: 'p1', result: 'fail' }, { post_id: 'p2', result: 'pass' }]
    }])
    expect(answersOf(written, 'default:thread_structure')[0]).toMatchObject({ result: 'pass', posts: null })
    expect(answersOf(written, 'default:source_fidelity')[0].posts.map((one) => one.result)).toEqual(['not_applicable', 'not_applicable'])
    expect(written.unanswered).toEqual(['default:language_formatting', 'default:clarity', 'default:media_consistency'])
    expect(await read()).toEqual(written)
  })

  it('keeps one answer per judge: a second one replaces only the answers of the same judge to the rules sent', async () => {
    await judge([fail('default:voice'), pass('default:clarity')])
    await judge([pass('default:voice')], { headers: { authorization: `Bearer ${carolToken}` } })
    await runAs({ uid: carol.id, via: 'oauth', family: 'mcp:claude', clientName: 'Claude' }, () => judge([pass('default:voice')]))
    const check = await judge([{ rule_id: 'default:voice', rule_version: 1, result: 'not_applicable' }])
    expect(answersOf(check, 'default:voice').map((one) => [one.judge, one.result]).sort()).toEqual([['api', 'pass'], ['mcp:claude', 'pass'], ['web', 'not_applicable']])
    expect(answersOf(check, 'default:clarity').map((one) => one.judge)).toEqual(['web'])
    expect(await read()).toEqual(check)
  })

  it.each([
    ['its text', { posts: [{ ...POSTS()[0], text: 'New words' }, POSTS()[1]] }],
    ['the quoted post', { posts: [{ ...POSTS()[0], embeddedTweet: 'https://x.com/a/status/12' }, POSTS()[1]] }],
    ['the order', { posts: POSTS().reverse() }]
  ])('shows an answer as outdated once the draft changed in %s, and as current again when it is put back', async (_name, body) => {
    await judge([fail('default:voice')])
    expect((await edit(body)).status).toBe(200)
    const check = await read()
    expect(answersOf(check, 'default:voice')).toMatchObject([{ status: 'outdated', result: 'fail', posts: null }])
    expect(check.unanswered).toEqual(QUESTIONS)
    await edit({ posts: POSTS() })
    expect(answersOf(await read(), 'default:voice')[0].status).toBe('current')
  })

  it.each([['an object', (url) => ({ url })], ['an address', (url) => url]])('shows an answer as outdated once an image (%s) is swapped, and keeps it current for a rule about other posts', async (_name, stored) => {
    const image = async (name) => db.pg.query("update drafts set posts = jsonb_set(posts, '{0,images}', $2::jsonb) where id = $1", [draft.id, JSON.stringify([stored(`https://example.com/${name}.png`)])])
    await image('one')
    const last = await make({ scope: 'last_post' })
    await judge([pass('default:media_consistency'), pass(last.id.toUpperCase())])
    await image('two')
    const check = await read()
    expect([answersOf(check, 'default:media_consistency')[0].status, answersOf(check, last.id)[0].status]).toEqual(['outdated', 'current'])
  })

  it('refuses an answer for an old draft (412) or an old, changed, unknown or turned off rule (409), and stores nothing of that request', async () => {
    const good = pass('default:clarity')
    expect(await judge([good], { version: 2 })).toMatchObject({ status: 412, code: 'draft_changed' })
    await change({ save: [{ id: 'default:voice', title: 'Changed' }, { id: 'default:thread_structure', enabled: false }] })
    for (const verdict of [pass('default:voice', 1), pass('default:thread_structure', 2), pass('default:open_marks'), pass(crypto.randomUUID()), pass('default:nothing')]) {
      const res = await judge([good, verdict])
      expect(res).toMatchObject({ status: 409, code: 'rule_changed' })
      expect(res.error).toMatch(/^verdicts\[1\] is not a question of this draft/)
    }
    expect(await rows()).toEqual([])
    expect((await judge([good, pass('default:voice', 2)])).status).toBe(200)
  })

  it('keeps evidence only when it is in the post, and takes a failure with nothing to quote', async () => {
    const wrong = [
      [fail('default:voice', { post_id: 'p9' }), 'failures[0].post_id must be the id of a post that the rule covers'],
      [fail('default:voice', { post_id: null }), 'failures[0].post_id must be the id of a post that the rule covers']
    ]
    for (const [verdict, message] of wrong) {
      const res = await judge([verdict])
      expect(res.status).toBe(400)
      expect(res.error).toContain(message)
    }
    const check = await judge([
      fail('default:media_consistency', { evidence: undefined }), fail('default:thread_structure', { post_id: undefined, evidence: 'טקסט' }), fail('default:voice', { post_id: 'p2', evidence: 'עולם' })
    ])
    expect(check.status).toBe(200)
    expect(answersOf(check, 'default:media_consistency')[0].failures[0].evidence).toBe('')
    expect(answersOf(check, 'default:thread_structure')[0].failures[0].post_id).toBe(null)
    // An inexact quote does not lose the answer: the piece that is in the post is kept, and an invented quote is stored as none.
    const kept = async (evidence, id = 'default:voice', failure = {}) => answersOf(await judge([fail(id, { evidence, ...failure })]), id)[0].failures[0].evidence
    expect(await kept('never written')).toBe('')
    expect(await kept('שלום')).toBe('')
    expect(await kept('"game changer"')).toBe('game changer')
    expect(await kept('It is a ... game changer...')).toBe('game changer')
    // The longest piece that is there wins, a piece too short to be a quote is not kept, and brackets around a cut are dropped.
    expect(await kept('This is a ... game changer')).toBe('game changer')
    expect(await kept('never written ... for us')).toBe('')
    expect(await kept('«This is a game» [...] never')).toBe('This is a game')
    expect(await kept('never written', 'default:thread_structure', { post_id: null })).toBe('')
  })

  it('covers only the posts in the scope of the rule', async () => {
    const first = await make({ scope: 'first_post' })
    expect((await judge([fail(first.id, { post_id: 'p2', evidence: '' })])).status).toBe(400)
    expect(answersOf(await judge([fail(first.id)]), first.id)[0].posts).toEqual([{ post_id: 'p1', result: 'fail' }])
  })

  it.each([
    [[], 'verdicts must be a list of 1 to 120 items'],
    [['a'], 'verdicts[0] must be a JSON object'],
    [[pass('default:voice'), pass('default:voice')], 'verdicts[1] names a rule that is already'],
    [[{ ...pass('default:voice'), judge: 'jev' }], 'verdicts[0] takes only rule_id, rule_version, result, failures'],
    [[{ ...pass('default:voice'), result: 'unsure' }], 'verdicts[0].result must be one of pass, fail, not_applicable'],
    [[{ ...pass('default:voice'), rule_version: '1' }], 'verdicts[0].rule_version must be'],
    [[{ ...fail('default:voice'), failures: [] }], 'verdicts[0].failures must have an item when the result is fail'],
    [[{ ...fail('default:voice'), result: 'pass' }], 'and none otherwise'],
    [[fail('default:voice', { feedback: ' ' })], 'verdicts[0].failures[0].feedback must be text of 1 to 1000'],
    [[fail('default:voice', { evidence: 'a'.repeat(1001) })], 'verdicts[0].failures[0].evidence must be text of at most 1000'],
    [[fail('default:voice', { severity: 'error' })], 'verdicts[0].failures[0] takes only']
  ])('refuses wrong answers (400): %j', async (verdicts, message) => {
    const res = await judge(verdicts)
    expect(res.status).toBe(400)
    expect(res.error).toContain(message)
    expect(await rows()).toEqual([])
  })

  it('a changed, turned off or deleted rule loses its answers, and a turned off rule asks nothing', async () => {
    const mine = await make()
    await judge([pass(mine.id), pass('default:voice'), pass('default:clarity')])
    await change({ save: [{ id: 'default:voice', enabled: false }], delete: [mine.id] })
    expect((await rows()).map((one) => one.rule_ref)).toEqual(['default:clarity'])
    expect((await read()).questions.map((one) => one.rule_id)).not.toContain('default:voice')
  })
})

describe('an answer and a lock at the same time', () => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms))

  it('a locked draft never holds an answer afterwards, whichever request wins', async () => {
    const statuses = new Set()
    for (const [lockMs, judgeMs] of [[0, 0], [0, 20], [0, 60], [3, 0], [8, 0], [15, 0], [30, 0], [60, 0]]) {
      const { id } = await db.insertDraft(carol.id, { title: 'Race', posts: POSTS() })
      const upload = await lockUpload(id)
      const [locked, answered] = await Promise.all([
        wait(lockMs).then(() => call(`/drafts/${id}/lock`, { method: 'POST', body: upload.body, headers: { 'if-match': '"1"' } })),
        wait(judgeMs).then(() => judge([fail('default:voice')], { id }))
      ])
      expect(locked.status).toBe(200)
      statuses.add(answered.status)
      expect(await rows()).toEqual([])
    }
    expect([...statuses].sort()).toEqual([200, 409])
  })

  it('holds the rules of the user, then takes the row lock of the draft, then reads it, in one transaction', async () => {
    const seen = []
    const spy = vi.spyOn(db.pg, 'query')
    await judge([pass('default:voice')])
    for (const [text] of spy.mock.calls) seen.push(text.trim().split(/\s+/).slice(0, 3).join(' '))
    spy.mockRestore()
    const at = seen.indexOf('BEGIN')
    expect(seen.slice(at)).toEqual(['BEGIN', 'select u.id from', 'select d.id from', 'select d.id, d.title,', 'insert into draft_rule_verdicts', 'COMMIT'])
  })
})

describe('text that is not a draft', () => {
  const check = (body) => send('/writing-rules/check', { method: 'POST', body })

  it('gives findings and questions, and stores nothing', async () => {
    const words = await make({ check_type: 'deterministic', config: { matcher: 'banned_words', words: ['game changer'] } })
    const res = await check({ posts: ['Fine', TEXT] })
    expect(res).toMatchObject({ status: 200, findings: [{ rule_id: words.id, post_id: '2', post_index: 2, match: 'game changer' }], counts: { warnings: 1 } })
    expect(res.questions[1]).toMatchObject({ rule_id: 'default:voice', rule_version: 1, post_ids: ['1', '2'] })
    expect(await rows()).toEqual([])
  })

  it.each([[{}], [{ posts: [] }], [{ posts: Array(26).fill('a') }], [{ posts: ['a'.repeat(4001)] }], [{ posts: [{ text: 'a' }] }], [{ posts: ['a'], id: 'x' }], [[]]])('refuses a wrong body (400)', async (body) => {
    expect((await check(body)).status).toBe(400)
  })
})

describe('testing rules on their examples', () => {
  const EXAMPLES = [{ expect: 'fail', posts: ['a game changer'] }, { expect: 'fail', posts: ['so disruptive'] }, { expect: 'pass', posts: ['We fixed it'] }, { expect: 'pass', posts: ['Not a game changer, they said'] }]
  const stored = async (id) => (await send('/writing-rules')).rules.find((rule) => rule.id === id).test_result

  it('scores a mechanical rule that misses and one that flags too much, and keeps the counts with the version tested', async () => {
    const rule = await make({ check_type: 'deterministic', config: { matcher: 'banned_words', words: ['game changer'] }, examples: EXAMPLES })
    const score = { caught: 1, missed: 1, passed: 1, false_alarms: 1, unscored: 0 }
    const res = await test({ ids: [rule.id.toUpperCase()] })
    expect(res).toMatchObject({ status: 200, questions: [], not_tested: [], results: [{ rule_id: rule.id, rule_version: 1, judge: 'app', score }] })
    expect(res.results[0].examples.map((one) => [one.example_index, one.expect, one.result])).toEqual([[0, 'fail', 'fail'], [1, 'fail', 'pass'], [2, 'pass', 'pass'], [3, 'pass', 'fail']])
    expect(await stored(rule.id)).toEqual({ app: { ...score, rule_version: 1, tested_at: expect.stringMatching(/Z$/) } })
  })

  it('hands out a question with its examples and never says what each should give; a second call with answers scores it', async () => {
    const rule = await make({ examples: EXAMPLES })
    const first = await test({ ids: [rule.id, 'default:voice'] })
    expect(first.results).toEqual([])
    expect(first.questions[0]).toEqual({ rule_id: rule.id, rule_version: 1, title: 'Mine', scope: 'post', question: 'Is it short?', examples: EXAMPLES.map(({ posts }, i) => ({ example_index: i, posts })) })
    expect(JSON.stringify(first)).not.toContain('expect')
    const verdicts = ['fail', 'pass', 'fail'].map((result, i) => ({ rule_id: rule.id, rule_version: 1, example_index: i, result }))
    const score = { caught: 1, missed: 1, passed: 0, false_alarms: 1, unscored: 1 }
    expect((await test({ verdicts })).results).toMatchObject([{ rule_id: rule.id, judge: 'web', score }])
    await test({ verdicts: verdicts.slice(0, 1) }, { headers: { authorization: `Bearer ${carolToken}` } })
    expect(await stored(rule.id)).toMatchObject({ web: score, api: { caught: 1, unscored: 3 } })
    expect((await db.pg.query('select test_result::text as t from writing_rules')).rows[0].t).not.toContain('game changer')
  })

  it('tests the rules that are on when no ids are sent, keeps nothing for an unchanged default, and drops the result on a reset', async () => {
    const all = await test({})
    expect([all.results.map((one) => one.rule_id), all.questions.map((one) => one.rule_id)]).toEqual([['default:open_marks'], QUESTIONS])
    expect(all.results[0].score).toMatchObject({ caught: 1, passed: 1 })
    expect((await db.pg.query('select count(*)::int as n from writing_rules')).rows[0].n).toBe(0)
    await change({ save: [{ id: 'default:open_marks', severity: 'error' }] })
    await test({ ids: ['default:open_marks'] })
    expect(await stored('default:open_marks')).toMatchObject({ app: { rule_version: 2 } })
    await change({ delete: ['default:open_marks'] })
    expect(await stored('default:open_marks')).toBe(null)
  })

  it('takes 20 rules in one call and names the rest', async () => {
    const save = Array.from({ length: 16 }, (_, i) => ({ title: `Rule ${i}`, category: 'voice', check_type: 'deterministic', config: { matcher: 'max_length', max: 5 }, examples: [{ expect: 'fail', posts: ['too long'] }] }))
    const { saved } = await change({ save })
    const res = await test({})
    expect(res.results).toHaveLength(14)
    expect(res.not_tested).toEqual(saved.slice(13).map((rule) => rule.id))
  })

  it.each([
    [{ ids: [] }, 400, 'ids must be a list of 1 to 20 items'],
    [{ ids: ['default:nothing'] }, 404, 'ids[0] is not a writing rule'],
    [{ verdicts: [{ ...pass(crypto.randomUUID()), example_index: 0 }] }, 404, 'verdicts[0] is not a writing rule'],
    [{ verdicts: [{ ...pass('default:open_marks'), example_index: 0 }] }, 400, 'the app answers this rule itself'],
    [{ verdicts: [{ ...pass('default:voice', 2), example_index: 0 }] }, 409, 'this rule changed since you read it'],
    [{ verdicts: [{ ...pass('default:voice'), example_index: 3 }] }, 400, 'verdicts[0].example_index must be'],
    [{ verdicts: [{ ...pass('default:voice'), example_index: 0 }, { ...pass('default:voice'), example_index: 0 }] }, 400, 'verdicts[1] answers an example that is already'],
    [{ ids: ['default:clarity'], verdicts: [{ ...pass('default:voice'), example_index: 0 }] }, 400, 'verdicts must be about the rules in ids'],
    [{ jev: true }, 400, 'Body takes only ids, verdicts, judge'],
    [{ judge: 'jev' }, 400, 'judge must be true or false'],
    [{ judge: true, verdicts: [] }, 400, 'not both']
  ])('refuses %j', async (body, status, message) => {
    const res = await test(body)
    expect(res.status).toBe(status)
    expect(res.error).toContain(message)
  })

  it("never tests another user's rule", async () => {
    const rule = await make({ examples: EXAMPLES })
    const cookie = await db.cookieFor(await db.insertUser({ github_id: 9, login: 'bob' }))
    expect((await test({ ids: [rule.id] }, { cookie })).status).toBe(404)
    expect((await test({ verdicts: [{ ...pass(rule.id), example_index: 0 }] }, { cookie })).status).toBe(404)
  })
})

describe('with sealing on', () => {
  beforeEach(() => {
    process.env.DRAFT_MASTER_KEY_1 = Buffer.alloc(32, 9).toString('base64')
    resetSealingGate()
  })
  afterEach(async () => {
    delete process.env.DRAFT_MASTER_KEY_1
    resetSealingGate()
    await db.pg.query('delete from user_data_keys')
    await db.pg.query('delete from data_key_masters')
  })

  it('stores an answer sealed, for this draft and this rule only, and reads it back', async () => {
    const { draft: sealed } = await send('/drafts', { method: 'POST', body: { title: 't', posts: POSTS() } })
    const written = await judge([fail('default:voice', { feedback: 'secret-feedback' }), pass('default:clarity')], { id: sealed.id })
    expect(written.status).toBe(200)
    const kept = await rows()
    for (const row of kept) expect(row.body).toMatch(SEALED_RE)
    expect(JSON.stringify(kept)).not.toMatch(/secret|game changer/)
    expect(await read({ cookie: carolCookie }, sealed.id)).toEqual(written)
    await db.pg.query("update draft_rule_verdicts set body = $1 where rule_ref = 'default:clarity'", [kept.find((row) => row.rule_ref === 'default:voice').body])
    expect((await read({}, sealed.id)).status).toBe(500)
  })
})
