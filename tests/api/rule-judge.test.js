// @vitest-environment node
// #1053 Task 4.1: asking Jev, the outside judge. Jev is a stand-in for fetch: no test calls the network. Real route(), real SQL (PGlite).
import { inspect } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { SEALED_RE } from '../../server/data-crypto.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { cleanupExpired } from '../../server/oauth/tokens.js'
import { defaultRules } from '../../src/utils/writingRules/defaults.js'
import { scoreExamples } from '../../src/utils/writingRules/engine.js'
import { examplesByLanguage, report } from '../../server/judge/examples.js'
import { call, carol, db, lockUpload, useLockDraftSetup } from './helpers/lock-draft.js'

useLockDraftSetup()

const TOKEN = 'fake-token-for-tests'
const POSTS = () => [
  { id: 'p1', text: 'first-text שלום', images: [{ url: 'https://img.example/one.png' }], embeddedTweet: null },
  { id: 'p2', text: 'second-text', images: [], embeddedTweet: null },
  { id: 'p3', text: 'third-text', images: [], embeddedTweet: null }
]
const QUESTIONS = defaultRules().filter((rule) => rule.check_type === 'llm_eval').map((rule) => rule.id)

let draft
let requests
/** What the stand-in answers: a chance for a question, from its name, its instructions and the state. */
let chance

const jev = vi.fn(async (url, init) => {
  const body = JSON.parse(init.body)
  requests.push({ url, init, body })
  const answers = Object.fromEntries(Object.entries(body.questions).map(([name, { instructions }]) => [name, { type: 'noul', noul: chance(name, instructions, body.state) }]))
  return Response.json({ model: body.model, answers, usage: { input_tokens: 1, output_tokens: 1 } })
})

const setFlag = (name, value) =>
  db.pg.query("insert into feature_flags (name, audience, value) values ($1, 'all', $2) on conflict (name) do update set audience = 'all', value = excluded.value", [name, value])

beforeEach(async () => {
  await setFlag('writing_rules', 'on')
  draft = await db.insertDraft(carol.id, { title: 'secret-title', posts: POSTS() })
  requests = []
  chance = (name) => (name.startsWith('skip') ? 0.1 : 0.9)
  process.env.VERCEL_OIDC_TOKEN = TOKEN
  vi.stubGlobal('fetch', jev)
})
afterEach(async () => {
  delete process.env.VERCEL_OIDC_TOKEN
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await db.pg.query('delete from judge_calls')
})

const send = async (path, options) => {
  const res = await call(path, options)
  return { status: res.status, ...(await res.json()) }
}
const read = () => send(`/drafts/${draft.id}/rule-check`)
const judge = (body = {}, options = {}) => send(`/drafts/${draft.id}/rule-check/judge`, { method: 'POST', body: { version: 1, ...body }, ...options })
const edit = (body) => send(`/drafts/${draft.id}`, { method: 'PATCH', body })
const lock = async (version) => call(`/drafts/${draft.id}/lock`, { method: 'POST', body: (await lockUpload(draft.id)).body, headers: { 'if-match': `"${version}"` } })
const change = (body) => send('/writing-rules', { method: 'PATCH', body })
const make = async (rule) => (await change({ save: [{ title: 'Mine', category: 'voice', check_type: 'llm_eval', config: { question: 'Is it short?' }, ...rule }] })).saved[0]
const rows = async () => (await db.pg.query('select * from draft_rule_verdicts order by rule_ref, judge')).rows
const answerOf = (check, id, by = 'jev') => check.questions.find((one) => one.rule_id === id).answers.find((one) => one.judge === by)
const counts = async () => (await db.pg.query('select user_id, calls from judge_calls order by user_id nulls last')).rows
const setCalls = (userId, calls) => db.pg.query("insert into judge_calls (user_id, day, calls) values ($1, (now() at time zone 'utc')::date, $2)", [userId, calls])

describe('asking Jev about a draft', () => {
  it('answers every question at once, stores the answers under jev, and reads them back', async () => {
    const check = await judge()
    expect(check).toMatchObject({ status: 200, version: 1, unanswered: [], judge_on: true })
    expect(answerOf(check, 'default:voice')).toMatchObject({
      judge: 'jev', rule_version: 1, status: 'current', result: 'pass', failures: [], probability: null,
      posts: ['p1', 'p2', 'p3'].map((id) => ({ post_id: id, result: 'pass', probability: 0.9 }))
    })
    expect(answerOf(check, 'default:thread_structure')).toMatchObject({ status: 'current', result: 'pass', probability: 0.9, posts: null })
    expect((await rows()).map((row) => [row.rule_ref, row.judge])).toEqual([...QUESTIONS].sort().map((id) => [id, 'jev']))
    expect(await read()).toEqual(check)
  })

  it('sends the pinned model, the token in the header, and only text: no title, picture address, id or account', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    await judge()
    expect(requests).toHaveLength(1)
    const [{ url, init, body }] = requests
    expect(timeout).toHaveBeenCalledWith(10_000)
    expect(url).toBe('https://ai-gateway.vercel.sh/typesafe/v1/systemone')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${TOKEN}` } })
    expect(body.model).toMatch(/^typesafe-ai\/jev-\d+\.\d+\.\d+$/)
    expect(body.state).toEqual({
      post_1_1: { text: 'first-text שלום', attached_but_not_shown: ['image'] },
      post_1_2: { text: 'second-text', attached_but_not_shown: [] },
      post_1_3: { text: 'third-text', attached_but_not_shown: [] }
    })
    // Three posts for five questions and the thread for one; two of the five name not_applicable and are asked again for it.
    expect(Object.keys(body.questions)).toHaveLength(3 * 5 + 1 + 3 * 2)
    for (const secret of ['secret-title', 'img.example', draft.id, carol.id, carol.login, TOKEN]) expect(init.body).not.toContain(secret)
  })

  it('0.7 and up passes, 0.3 and down fails, and between is unsure, which is no pass and leaves the question open', async () => {
    const rule = await make()
    const chances = { post_1_1: 0.7, post_1_2: 0.69, post_1_3: 1 }
    chance = (name, text) => chances[/post_1_\d/.exec(text)[0]]
    const unsure = await judge({ rule_ids: [rule.id] })
    expect(answerOf(unsure, rule.id)).toMatchObject({ status: 'current', result: 'unsure', posts: [{ result: 'pass' }, { result: 'unsure', probability: 0.69 }, { result: 'pass' }] })
    expect(unsure.unanswered).toContain(rule.id)
    Object.assign(chances, { post_1_1: 0.3, post_1_2: 0.31 })
    const failed = await judge({ rule_ids: [rule.id] })
    expect(answerOf(failed, rule.id)).toMatchObject({ result: 'fail', posts: [{ result: 'fail' }, { result: 'unsure' }, { result: 'pass' }] })
    expect(failed.unanswered).not.toContain(rule.id)
  })

  it('a question that names not_applicable can get that answer, and a doubt about it is unsure', async () => {
    chance = (name, text) => (name.startsWith('skip') ? { post_1_1: 0.95, post_1_2: 0.5, post_1_3: 0.1 }[/post_1_\d/.exec(text)[0]] : 0.9)
    expect(answerOf(await judge({ rule_ids: ['default:source_fidelity'] }), 'default:source_fidelity')).toMatchObject({
      result: 'unsure', posts: [{ result: 'not_applicable', probability: null }, { result: 'unsure' }, { result: 'pass' }]
    })
  })

  it('one post sends only that post, and keeps the results of the others', async () => {
    await judge({ rule_ids: ['default:voice'] })
    const posts = POSTS()
    posts[1].text = 'second-text again'
    expect((await edit({ posts })).status).toBe(200)
    const stale = answerOf(await read(), 'default:voice')
    expect(stale).toMatchObject({ status: 'partial', result: 'pass', posts: [{ post_id: 'p1' }, { post_id: 'p3' }] })
    expect((await read()).unanswered).toContain('default:voice')

    chance = (name) => (name.startsWith('skip') ? 0 : 0.2)
    const { version } = await read()
    const check = await judge({ version, post_id: 'p2' })
    expect(Object.keys(requests[1].body.state)).toEqual(['post_1_2'])
    expect(requests[1].init.body).not.toMatch(/first-text|third-text|whole thread|post_1_1|post_1_3/)
    expect(answerOf(check, 'default:voice')).toMatchObject({ status: 'partial', result: 'fail', posts: [{ post_id: 'p1', result: 'pass' }, { post_id: 'p2', result: 'fail' }, { post_id: 'p3', result: 'pass' }] })
    expect(answerOf(check, 'default:clarity')).toMatchObject({ status: 'partial', result: 'fail', posts: [{ post_id: 'p2' }] })
    expect(answerOf(check, 'default:thread_structure')).toBeUndefined()
  })

  it('a pass is not current after another post that Jev saw changed, until the whole draft is judged again', async () => {
    await judge({ rule_ids: ['default:source_fidelity'] })
    const posts = POSTS()
    posts[0].text = 'another source'
    await edit({ posts })
    const one = await judge({ version: 2, rule_ids: ['default:source_fidelity'], post_id: 'p1' })
    expect(answerOf(one, 'default:source_fidelity')).toMatchObject({ status: 'partial', result: 'pass', posts: [{ post_id: 'p1' }, { post_id: 'p2' }, { post_id: 'p3' }] })
    expect(one.unanswered).toContain('default:source_fidelity')
    const all = await judge({ version: 2, rule_ids: ['default:source_fidelity'] })
    expect(answerOf(all, 'default:source_fidelity').status).toBe('current')
  })

  it('posts that were each judged alone make a current answer, and a change elsewhere leaves it', async () => {
    const rule = await make({ scope: 'first_post' })
    expect(answerOf(await judge({ rule_ids: [rule.id] }), rule.id).status).toBe('current')
    const posts = POSTS()
    posts[2].text = 'changed'
    await edit({ posts })
    expect(answerOf(await read(), rule.id).status).toBe('current')
    for (const id of ['p1', 'p2', 'p3']) await judge({ version: 2, rule_ids: ['default:voice'], post_id: id })
    expect(answerOf(await read(), 'default:voice').status).toBe('current')
  })

  it('an answer is outdated when all its text or its rule changed', async () => {
    const rule = await make({ scope: 'first_post' })
    const thread = await make({ scope: 'thread' })
    await judge({ rule_ids: [rule.id, thread.id] })
    const posts = POSTS()
    posts[0].images = ['https://img.example/two.png']
    await edit({ posts })
    const check = await read()
    expect([answerOf(check, rule.id), answerOf(check, thread.id)]).toEqual([
      expect.objectContaining({ status: 'outdated', posts: null }), expect.objectContaining({ status: 'outdated', probability: null })
    ])
  })

  it("leaves the other judges' answers, and they leave Jev's", async () => {
    await judge({ rule_ids: ['default:voice'] })
    const check = await send(`/drafts/${draft.id}/rule-check/verdicts`, { method: 'POST', body: { version: 1, verdicts: [{ rule_id: 'default:voice', rule_version: 1, result: 'not_applicable' }] } })
    expect(answerOf(check, 'default:voice')).toMatchObject({ status: 'current', result: 'pass' })
    expect((await judge({ rule_ids: ['default:voice'] })).questions.find((one) => one.rule_id === 'default:voice').answers).toHaveLength(2)
  })

  it('splits a long thread into requests that fit, and refuses one that is too long', async () => {
    const long = Array.from({ length: 25 }, (_, i) => ({ id: `p${i}`, text: `${i} ${'א'.repeat(3900)}`, images: [], embeddedTweet: null }))
    draft = await db.insertDraft(carol.id, { posts: long })
    const voice = await judge({ rule_ids: ['default:voice'] })
    expect(answerOf(voice, 'default:voice')).toMatchObject({ status: 'current', result: 'pass' })
    expect(answerOf(voice, 'default:voice').posts).toHaveLength(25)
    expect(requests.length).toBeGreaterThan(1)
    for (const { init } of requests) expect(Buffer.byteLength(init.body)).toBeLessThan(120_000)
    expect((await counts())[0].calls).toBe(requests.length)
    const sent = requests.length
    expect(await judge({ rule_ids: ['default:thread_structure'] })).toMatchObject({ status: 413, code: 'too_long_to_judge' })
    expect(await judge({ rule_ids: QUESTIONS.filter((id) => id !== 'default:thread_structure') })).toMatchObject({ status: 413, error: expect.stringContaining('too much for the judge at once') })
    // Ten of these posts fit in a request, but not next to one question.
    draft = await db.insertDraft(carol.id, { posts: long.slice(0, 10) })
    expect(await judge({ rule_ids: ['default:thread_structure'] })).toMatchObject({ status: 413, error: expect.stringContaining('too long for the judge') })
    expect(requests).toHaveLength(sent)
  })

  it.each([
    [{ version: '1' }, 400, 'version must be'],
    [{ version: 2 }, 412, 'The draft changed'],
    [{ post_id: 'nope' }, 400, 'post_id must be the id of a post'],
    [{ rule_ids: [] }, 400, 'rule_ids must be a list'],
    [{ rule_ids: ['default:open_marks'] }, 400, 'rule_ids[0] must be the id of a question'],
    [{ rule_ids: ['default:thread_structure'], post_id: 'p1' }, 400, 'about this post by itself'],
    [{ judge: 'jev' }, 400, 'Body takes only version, post_id, rule_ids']
  ])('refuses %j and sends nothing', async (body, status, message) => {
    const res = await judge(body)
    expect([res.status, res.error]).toEqual([status, expect.stringContaining(message)])
    expect(requests).toEqual([])
    expect(await counts()).toEqual([])
  })
})

describe('when Jev may not be asked, or does not answer', () => {
  it('never sends a locked draft', async () => {
    expect((await lock(1)).status).toBe(200)
    const { version } = (await db.pg.query('select version from drafts where id = $1', [draft.id])).rows[0]
    expect(await judge({ version })).toMatchObject({ status: 409, code: 'locked' })
    expect(requests).toEqual([])
  })

  it('signs in with the token of the request being answered, never an older one', async () => {
    delete process.env.VERCEL_OIDC_TOKEN
    const context = Symbol.for('@vercel/request-context')
    try {
      for (const token of ['token-of-one', 'token-of-two']) {
        globalThis[context] = { get: () => ({ headers: { 'x-vercel-oidc-token': token } }) }
        expect((await judge()).status).toBe(200)
      }
    } finally {
      delete globalThis[context]
    }
    expect(requests.map(({ init }) => init.headers.authorization)).toEqual(['Bearer token-of-one', 'Bearer token-of-two'])
  })

  it('with no token the judge is off, says so, and the rest works', async () => {
    delete process.env.VERCEL_OIDC_TOKEN
    expect(await judge()).toMatchObject({ status: 503, code: 'judge_off' })
    expect(await send('/writing-rules/check', { method: 'POST', body: { posts: ['a'], judge: true } })).toMatchObject({ status: 503, code: 'judge_off' })
    expect(await send('/writing-rules/test', { method: 'POST', body: { judge: true } })).toMatchObject({ status: 503, code: 'judge_off' })
    expect(await read()).toMatchObject({ status: 200, judge_on: false })
    expect(await send('/writing-rules')).toMatchObject({ status: 200, judge_on: false })
    expect([requests, await counts()]).toEqual([[], []])
  })

  const answers = (value) => async (url, init) => Response.json({ answers: Object.fromEntries(Object.keys(JSON.parse(init.body).questions).map((name, i) => [name, i === 0 ? value : { noul: 0.9 }])) })
  it.each([
    ['a timeout', async (url, { signal }) => { expect(signal).toBeInstanceOf(AbortSignal); throw new DOMException('second-text', 'TimeoutError') }],
    ['a refusal', async () => new Response('second-text', { status: 429 })],
    ['text that is not JSON', async () => new Response('second-text')],
    ['no answers', async () => Response.json({})],
    ['null', async () => Response.json(null)],
    ['a refusal that holds answers', async (...args) => new Response(await (await jev(...args)).text(), { status: 429 })],
    ['a missing answer', answers(undefined)],
    ['a word for a number', answers({ noul: '0.9' })],
    ['a number over 1', answers({ noul: 7 })]
  ])('%s is an error, never a pass; nothing is stored, and no text or token is logged', async (name, fake) => {
    vi.stubGlobal('fetch', fake)
    const logs = ['log', 'warn', 'error', 'info'].map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
    expect(await judge()).toMatchObject({ status: 502, code: 'judge_failed' })
    expect(await rows()).toEqual([])
    const logged = inspect(logs.map((spy) => spy.mock.calls), { depth: null }) // unlike JSON, it shows what an Error says
    expect(logged).toContain('[judge] failed')
    expect(logged).not.toMatch(/-text|fake-token|secret-title/)
  })

  it('stores nothing when the draft, a rule or the lock changed while Jev was thinking', async () => {
    const during = (act) => vi.stubGlobal('fetch', async (...args) => { vi.stubGlobal('fetch', jev); await act(); return jev(...args) })
    during(() => edit({ title: 'new' }))
    expect(await judge()).toMatchObject({ status: 412, code: 'draft_changed' })
    during(() => change({ save: [{ id: 'default:voice', enabled: false }] }))
    expect(await judge({ version: 2 })).toMatchObject({ status: 409, code: 'rule_changed' })
    during(() => lock(2))
    expect(await judge({ version: 2 })).toMatchObject({ status: 409, code: 'locked' })
    expect(await rows()).toEqual([])
  })
})

describe('the daily limits', () => {
  it('counts each request for the user and for the app', async () => {
    await judge({ rule_ids: ['default:voice'] })
    await judge({ rule_ids: ['default:voice'] })
    expect(await counts()).toEqual([{ user_id: carol.id, calls: 2 }, { user_id: null, calls: 2 }])
  })

  it('refuses the user past 200 a day, and that takes nothing from the app', async () => {
    await setCalls(carol.id, 199)
    expect((await judge()).status).toBe(200)
    expect(await judge()).toMatchObject({ status: 429, code: 'judge_limit', error: expect.stringContaining('200') })
    expect(requests).toHaveLength(1)
    expect(await counts()).toEqual([{ user_id: carol.id, calls: 200 }, { user_id: null, calls: 1 }])
  })

  it('refuses everyone past 2,000 a day for the app, and that takes nothing from the user', async () => {
    await setCalls(null, 2000)
    expect(await judge()).toMatchObject({ status: 429, code: 'judge_limit' })
    expect(requests).toEqual([])
    // The refusal is not the user's doing, so it takes nothing from their day.
    expect(await counts()).toEqual([{ user_id: null, calls: 2000 }])
  })

  it('starts again the next day, and old rows are deleted', async () => {
    await db.pg.query("insert into judge_calls (user_id, day, calls) values ($1, (now() at time zone 'utc')::date - 1, 200), (null, (now() at time zone 'utc')::date - 30, 2000)", [carol.id])
    expect((await judge()).status).toBe(200)
    await cleanupExpired()
    expect((await db.pg.query('select count(*)::int as n from judge_calls')).rows[0].n).toBe(3)
  })
})

describe('loose text and rule tests', () => {
  it('judges text that is not a draft, and stores nothing', async () => {
    chance = (name, text) => (text.includes('post_1_2') ? 0.1 : 0.9)
    const check = await send('/writing-rules/check', { method: 'POST', body: { posts: ['one', 'two'], judge: true } })
    expect(check.status).toBe(200)
    expect(answerOf(check, 'default:voice')).toMatchObject({ judge: 'jev', result: 'fail', posts: [{ post_id: '1', result: 'pass' }, { post_id: '2', result: 'fail' }] })
    expect(await rows()).toEqual([])
    expect(requests).toHaveLength(1)
  })

  it('scores question rules on their examples at once, and never sends what an example should give', async () => {
    const examples = [{ expect: 'fail', posts: ['bad one'] }, { expect: 'pass', posts: ['good'] }, { expect: 'pass', posts: ['fine', 'bad two'] }, { expect: 'fail', posts: ['unclear'] }]
    const rule = await make({ examples })
    chance = (name, text, state) => {
      const { text: post } = state[/post_\d+_\d+/.exec(text)[0]]
      return post === 'unclear' ? 0.5 : post.startsWith('bad') ? 0.1 : 0.9
    }
    const { results, questions } = await send('/writing-rules/test', { method: 'POST', body: { ids: [rule.id, 'default:open_marks'], judge: true } })
    expect(questions).toEqual([])
    expect(results[0]).toMatchObject({ judge: 'jev', score: { caught: 1, missed: 0, passed: 1, false_alarms: 1, unscored: 1 }, examples: [{ result: 'fail' }, { result: 'pass' }, { result: 'fail' }, { result: 'unsure' }] })
    expect(results[1].judge).toBe('app')
    expect(requests[0].init.body).not.toContain('expect')
    const { rules } = await send('/writing-rules')
    expect(rules.find((one) => one.id === rule.id).test_result.jev).toMatchObject({ caught: 1, unscored: 1 })
  })

  it('gives no answer for an example without the post that the rule is about', async () => {
    const rule = await make({ scope: 'second_post', enabled: false, examples: [{ expect: 'fail', posts: ['alone'] }] })
    const { results } = await send('/writing-rules/test', { method: 'POST', body: { ids: [rule.id], judge: true } })
    expect(results[0]).toMatchObject({ judge: 'jev', score: { unscored: 1 }, examples: [{ result: null }] })
    expect(requests).toEqual([])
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

  it("stores Jev's answers sealed, and reads them back", async () => {
    draft = (await send('/drafts', { method: 'POST', body: { title: 't', posts: POSTS() } })).draft
    const check = await judge()
    expect(check.status).toBe(200)
    for (const row of await rows()) expect(row.body).toMatch(SEALED_RE)
    expect(await read()).toEqual(check)
  })
})

describe('server/judge/examples.js', () => {
  it('has examples that pass and that fail for every default question in both languages, and reports each language apart', async () => {
    const rules = examplesByLanguage()
    expect(rules).toHaveLength(QUESTIONS.length * 2)
    for (const { id, examples } of rules) expect([id, new Set(examples.map((one) => one.expect))]).toEqual([id, new Set(['pass', 'fail'])])
    const text = await report()
    for (const rule of rules) {
      const { passed, missed } = scoreExamples(rule, rule.examples.map(() => 'pass'))
      expect(text).toContain(`| ${rule.title} | ${rule.language} | ${passed} | ${missed} | 0 |`)
    }
  })
})
