// @vitest-environment node
// #1053 Task 4: an answer and a lock at the same time, checking text that is not a draft, and testing writing rules on their examples. Checking a draft is in rule-check.test.js.
// Real route(), real SQL (PGlite).
import { describe, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { call, carol, carolToken, db, lockUpload } from './helpers/lock-draft.js'
import { change, fail, judge, make, pass, POSTS, QUESTIONS, rows, send, TEXT, useRuleCheckSetup } from './helpers/rule-check.js'

useRuleCheckSetup()

const test = (body, options) => send('/writing-rules/test', { method: 'POST', body, ...options })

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
