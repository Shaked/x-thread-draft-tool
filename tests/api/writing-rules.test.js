// @vitest-environment node
// #1053 Task 3: GET and PATCH /writing-rules. Real route(), real SQL (PGlite).
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { route } from '../../server/router.js'
import { SEALED_RE } from '../../server/data-crypto.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { defaultRules } from '../../src/utils/writingRules/defaults.js'
import { apiRequest, setupTestDb } from './helpers/db.js'

let db
let alice
let bob
let cookies

const setFlag = (audience, value) =>
  db.pg.query("insert into feature_flags (name, audience, value) values ('writing_rules', $1, $2) on conflict (name) do update set audience = excluded.audience, value = excluded.value", [audience, value])

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  await setFlag('all', 'on')
  alice = await db.insertUser({ github_id: 1, login: 'alice' })
  bob = await db.insertUser({ github_id: 2, login: 'bob' })
  cookies = { alice: await db.cookieFor(alice), bob: await db.cookieFor(bob) }
})

const words = (over = {}) => ({ title: 'No hype', category: 'vocabulary', check_type: 'deterministic', config: { matcher: 'banned_words', words: ['game changer'] }, ...over })
const send = async (method, body, { as = 'alice', search = '' } = {}) => {
  const res = await route(apiRequest(`/api/writing-rules${search}`, { method, body, cookie: cookies[as] }))
  return { status: res.status, ...(await res.json()) }
}
const list = async (options) => {
  const { status, rules } = await send('GET', undefined, options)
  expect(status).toBe(200)
  return rules
}
const change = (body, options) => send('PATCH', body, options)
const make = async (over, options) => (await change({ save: [words(over)] }, options)).saved[0]
const own = async (options) => (await list(options)).filter((rule) => rule.default_key === null)
const find = async (id, options) => (await list(options)).find((rule) => rule.id === id)
const rows = async (user = alice) => (await db.pg.query('select * from writing_rules where user_id = $1 order by position, created_at', [user.id])).rows
const answer = (draft, user, ref) =>
  db.pg.query("insert into draft_rule_verdicts (draft_id, user_id, rule_ref, judge, rule_version, body) values ($1, $2, $3, 'jev', 1, '{}')", [draft.id, user.id, ref])
const answers = async () => (await db.pg.query('select rule_ref, user_id from draft_rule_verdicts order by rule_ref')).rows

describe('reading', () => {
  it('gives a new user the defaults and writes nothing; examples come as counts, or in full when asked', async () => {
    const rules = await list()
    expect(rules.map((rule) => rule.id)).toEqual(defaultRules().map((rule) => rule.id))
    expect(rules[1]).toMatchObject({ id: 'default:voice', default_key: 'voice', enabled: true, version: 1, changed: false, test_result: null, example_counts: { pass: 1, fail: 2 } })
    expect(rules[1]).not.toHaveProperty('examples')
    expect((await list({ search: '?examples=1' }))[1].examples).toHaveLength(3)
    expect(await rows()).toEqual([])
  })

  it('is refused signed out (401) and with the flag off (403), for a write too', async () => {
    for (const [method, body] of [['GET'], ['PATCH', { save: [words()] }]]) {
      expect((await route(apiRequest('/api/writing-rules', { method, body }))).status).toBe(401)
      for (const [audience, value] of [['all', 'off'], ['none', 'on'], ['admin', 'on']]) {
        await setFlag(audience, value)
        expect(await send(method, body)).toEqual({ status: 403, error: 'Writing rules are not turned on for this account.', code: 'writing_rules_off' })
      }
      await setFlag('all', 'on')
    }
    expect(await rows()).toEqual([])
  })
})

describe('changing', () => {
  it('makes rules in the order sent, changes only the fields sent, and deletes', async () => {
    const { status, saved, deleted, reset } = await change({ save: [words({ title: 'One' }), words({ title: 'שתיים' })] })
    expect([status, deleted, reset]).toEqual([200, [], []])
    expect(saved.map((rule) => [rule.title, rule.version, rule.changed])).toEqual([['One', 1, false], ['שתיים', 1, false]])
    await make({ title: 'Three' })
    expect((await own()).map((rule) => rule.title)).toEqual(['One', 'שתיים', 'Three'])

    const edited = (await change({ save: [{ id: saved[0].id.toUpperCase(), severity: 'error', version: 1 }] })).saved[0]
    expect(edited).toEqual({ ...saved[0], severity: 'error', version: 2 })
    expect(await find(saved[0].id)).toEqual(edited)

    expect(await change({ delete: [saved[1].id] })).toEqual({ status: 200, saved: [], deleted: [saved[1].id], reset: [] })
    expect((await own()).map((rule) => rule.title)).toEqual(['One', 'Three'])
  })

  it('a rule stored before presets is general: it reads with no preset, and a save that changes nothing keeps its version', async () => {
    const rule = await make()
    const { body } = (await rows())[0]
    const { presets, ...old } = JSON.parse(body)
    expect(presets).toEqual([])
    await db.pg.query('update writing_rules set body = $1 where id = $2', [JSON.stringify(old), rule.id])
    expect(await find(rule.id)).toMatchObject({ presets: [], version: 1 })
    expect((await change({ save: [{ id: rule.id, presets: [] }] })).saved[0].version).toBe(1)
    expect((await change({ save: [{ id: rule.id, presets: ['X Hebrew'] }] })).saved[0]).toMatchObject({ presets: ['X Hebrew'], version: 2 })
  })

  it('lists the presets, and with ?preset= only the general rules and the rules of that preset', async () => {
    const hebrew = await make({ presets: ['X Hebrew'] })
    const other = await make({ presets: ['LinkedIn'] })
    const general = await make()
    const all = await send('GET')
    expect(all.presets).toEqual([{ name: 'X Hebrew', rules: 1 }, { name: 'LinkedIn', rules: 1 }])
    expect(all.rules.map((rule) => rule.id)).toEqual(expect.arrayContaining([hebrew.id, other.id, general.id]))
    const chosen = (await list({ search: '?preset=x%20hebrew' })).map((rule) => rule.id)
    expect(chosen).toEqual([...defaultRules().map((rule) => rule.id), hebrew.id, general.id])
    expect(await send('GET', undefined, { search: '?preset=Blog' })).toMatchObject({ status: 400, code: 'unknown_preset', error: expect.stringContaining('X Hebrew; LinkedIn') })
    expect(await send('GET', undefined, { search: '?preset=' })).toMatchObject({ status: 400 })
  })

  it('writes nothing for a save that changes nothing', async () => {
    const rule = await make()
    const before = await rows()
    const { saved } = await change({ save: [{ id: rule.id, title: 'No hype', enabled: true }, { id: 'default:voice', enabled: true }] })
    expect(saved.map((one) => one.version)).toEqual([1, 1])
    expect(await rows()).toEqual(before)
  })

  it('keeps a changed default under its own id, above the version in code, and resets it on delete with a new version', async () => {
    const [saved] = (await change({ save: [{ id: 'default:voice', enabled: false, version: 1 }] })).saved
    expect(saved).toMatchObject({ id: 'default:voice', default_key: 'voice', enabled: false, version: 2, changed: true })
    const all = await list()
    expect(all).toHaveLength(defaultRules().length)
    expect(all[1]).toEqual(saved)
    expect((await change({ save: [{ id: 'default:voice', title: 'Mine' }] })).saved[0]).toMatchObject({ title: 'Mine', enabled: false, version: 3 })
    // The uuid of its row is never shown and never accepted.
    const [row] = await rows()
    expect(JSON.stringify(await list())).not.toContain(row.id)
    expect((await change({ save: [{ id: row.id, enabled: true }] })).status).toBe(404)
    expect((await change({ delete: [row.id] })).status).toBe(404)

    const { deleted, reset } = await change({ delete: ['default:voice', 'default:clarity'] })
    expect(deleted).toEqual([])
    expect(reset.map((rule) => [rule.id, rule.version, rule.changed, rule.enabled])).toEqual([['default:voice', 4, false, true], ['default:clarity', 1, false, true]])
    expect((await list())[1]).toEqual(reset[0])
    expect((await rows()).map((one) => [one.default_key, one.body])).toEqual([['voice', '']])
  })

  it('never uses the version number of a default again after a reset: an old answer or an old save cannot pass for a current one', async () => {
    const save = async (rule) => (await change({ save: [{ id: 'default:voice', ...rule }] }))
    expect((await save({ title: 'First' })).saved[0].version).toBe(2)
    expect((await change({ delete: ['default:voice'] })).reset[0]).toMatchObject({ version: 3, title: defaultRules()[1].title })
    expect((await change({ delete: ['default:voice'] })).reset[0].version).toBe(3)
    expect((await save({ title: 'Second' })).saved[0]).toMatchObject({ version: 4, changed: true })
    expect(await save({ title: 'Stale', version: 2 })).toMatchObject({ status: 412, code: 'rule_changed' })
    expect(await find('default:voice')).toMatchObject({ title: 'Second', version: 4 })
  })

  it('deletes the stored answers of a rule that was changed, reset or deleted, and of no other rule or user', async () => {
    const [draft, theirs] = [await db.insertDraft(alice.id), await db.insertDraft(bob.id)]
    const [changed, gone, kept] = (await change({ save: [words(), words(), words()] })).saved
    await change({ save: [{ id: 'default:clarity', enabled: false }] })
    for (const ref of [changed.id, gone.id, kept.id, 'default:voice', 'default:clarity']) await answer(draft, alice, ref)
    await answer(theirs, bob, 'default:voice')
    await change({ save: [{ id: changed.id, title: 'New' }, { id: kept.id, title: kept.title }, { id: 'default:voice', enabled: false }], delete: [gone.id, 'default:clarity'] })
    expect(await answers()).toEqual([{ rule_ref: kept.id, user_id: alice.id }, { rule_ref: 'default:voice', user_id: bob.id }].sort((a, b) => (a.rule_ref < b.rule_ref ? -1 : 1)))
  })

  it.each([
    ['a bad item after good ones', (id) => ({ save: [words(), { id, title: 'Changed' }, words({ config: { matcher: 'banned_words', words: [] } })] }), 400, 'save[2]: config.words must be a list of 1 to 200 items'],
    ['a pattern that does not compile', (id) => ({ save: [{ id, title: 'Changed' }, words({ config: { matcher: 'regex', pattern: '(?=a)' } })] }), 400, 'save[1]: config.pattern cannot be used: '],
    ['a rule that is not there', (id) => ({ save: [{ id, title: 'Changed' }], delete: ['00000000-0000-4000-8000-000000000000'] }), 404, 'delete[0] is not a writing rule of this account'],
    ['an old version', (id) => ({ save: [words(), { id: 'default:voice', enabled: false }, { id, title: 'Changed', version: 7 }] }), 412, 'save[2]: this rule changed since you read it. It is now version 1'],
    ['the same rule twice', (id) => ({ save: [{ id, title: 'Changed' }], delete: [id] }), 400, 'delete[0] names a rule that is already in this request'],
    ['a field the server sets', (id) => ({ save: [{ id, title: 'Changed' }, words({ default_key: 'voice' })] }), 400, 'save[1]: rule has an unknown field: default_key'],
    ['a null field', (id) => ({ save: [{ id, enabled: null }] }), 400, 'save[0]: enabled must be true or false']
  ])('is all or nothing: %s', async (_name, body, status, error) => {
    const rule = await make()
    const before = await rows()
    const res = await change(body(rule.id))
    expect(res.status).toBe(status)
    expect(res.error).toContain(error)
    if (status === 412) expect(res.code).toBe('rule_changed')
    expect(await rows()).toEqual(before)
  })

  it.each([
    [null, 'Body must be a JSON object'],
    [{}, 'Send 1 to 20 changes'],
    [{ save: Array(15).fill(words()), delete: Array(6).fill('default:voice') }, 'Send 1 to 20 changes'],
    [{ save: words() }, 'save and delete must be lists'],
    [{ saves: [] }, 'Body takes only save and delete'],
    [{ save: ['a'] }, 'save[0] must be an object'],
    [{ save: [{ id: 'default:nothing', enabled: false }] }, 'save[0].id must be the id of a writing rule'],
    [{ delete: [7] }, 'delete[0] must be the id of a writing rule'],
    [{ save: [words({ version: 1 })] }, 'save[0].version must be']
  ])('refuses a wrong body: %j', async (body, error) => {
    const res = await change(body)
    expect(res.status).toBe(400)
    expect(res.error).toContain(error)
  })

  it('stops at 100 rules of the user: defaults do not count, and a delete in the same request makes room', async () => {
    await db.pg.query(`insert into writing_rules (user_id, body) select $1, $2 from generate_series(1, 99)`, [alice.id, JSON.stringify(words({ description: '', scope: 'post', severity: 'warning', examples: [] }))])
    await change({ save: [{ id: 'default:voice', enabled: false }] })
    const last = await make()
    expect(await change({ save: [words()] })).toMatchObject({ status: 409, code: 'too_many' })
    expect((await change({ save: [words()], delete: [last.id] })).status).toBe(200)
    expect((await change({ save: [{ id: 'default:clarity', enabled: false }] })).status).toBe(200)
    expect(await own()).toHaveLength(100)
  })
})

describe('two users', () => {
  it('never see, change or delete a rule of each other, and each has its own copy of a changed default', async () => {
    const rule = await make({ title: 'Of Alice' })
    await change({ save: [{ id: 'default:voice', title: 'Voice of Alice' }] })
    const before = await rows()
    expect(JSON.stringify(await list({ as: 'bob' }))).not.toContain('Alice')
    for (const body of [{ save: [{ id: rule.id, title: 'Hacked' }] }, { delete: [rule.id] }]) expect((await change(body, { as: 'bob' })).status).toBe(404)
    await change({ save: [{ id: 'default:voice', enabled: false }] }, { as: 'bob' })
    await change({ delete: ['default:voice'] }, { as: 'bob' })
    expect(await rows()).toEqual(before)
  })
})

describe('with sealing on', () => {
  beforeEach(() => {
    process.env.DRAFT_MASTER_KEY_1 = Buffer.alloc(32, 7).toString('base64')
    resetSealingGate()
  })
  afterEach(async () => {
    delete process.env.DRAFT_MASTER_KEY_1
    resetSealingGate()
    await db.pg.query('delete from user_data_keys')
    await db.pg.query('delete from data_key_masters')
  })

  it('stores only sealed text, reads it back, and a body moved to another row does not open', async () => {
    const [one, two] = (await change({ save: [words({ title: 'סודי secret-title' }), words({ title: 'Other' })] })).saved
    await change({ save: [{ id: one.id, enabled: false }, { id: 'default:voice', title: 'secret-voice' }] })
    const stored = await rows()
    expect(stored).toHaveLength(3)
    for (const row of stored) expect(row.body).toMatch(SEALED_RE)
    expect(JSON.stringify(stored)).not.toMatch(/secret|סודי/)
    expect(await find(one.id)).toMatchObject({ title: 'סודי secret-title', enabled: false, version: 2 })
    expect(await find('default:voice')).toMatchObject({ title: 'secret-voice' })

    await db.pg.query('update writing_rules set body = (select body from writing_rules where id = $1) where id = $2', [one.id, two.id])
    expect(await send('GET')).toEqual({ status: 500, error: 'This rule could not be opened' })
  })
})
