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

  it('lists the presets, the default one first, and with ?preset= only the rules of that preset', async () => {
    const hebrew = await make({ presets: ['X Hebrew'] })
    const other = await make({ presets: ['LinkedIn'] })
    const plain = await make()
    const both = await make({ presets: ['default', 'X Hebrew'] })
    const all = await send('GET')
    const inDefault = defaultRules().length + 2
    expect(all.presets).toEqual([{ name: 'Default', rules: inDefault, default: true }, { name: 'X Hebrew', rules: 2 }, { name: 'LinkedIn', rules: 1 }])
    expect(all.rules.map((rule) => rule.id)).toEqual(expect.arrayContaining([hebrew.id, other.id, plain.id, both.id]))
    expect((await list({ search: '?preset=x%20hebrew' })).map((rule) => rule.id)).toEqual([hebrew.id, both.id])
    expect((await list({ search: '?preset=Default' })).map((rule) => rule.id)).toEqual([...defaultRules().map((rule) => rule.id), plain.id, both.id])
    expect(await send('GET', undefined, { search: '?preset=Blog' })).toMatchObject({ status: 400, code: 'unknown_preset', error: expect.stringContaining('Default; X Hebrew; LinkedIn') })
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
    [{ saves: [] }, 'Body takes only save, delete and presets'],
    [{ presets: [] }, 'presets takes only save and delete'],
    [{ presets: { save: [{ name: ' ' }] } }, 'presets.save[0].name: Give the preset a name.'],
    [{ presets: { save: [{ name: 'A', to: 'B' }] } }, 'presets.save[0] takes only name, from, language, fix_attempts'],
    [{ presets: { save: [{ name: 'A', language: 'Hebrew!' }] } }, 'presets.save[0].language must be a language tag such as he or en, or null'],
    [{ presets: { save: [{ name: 'A', fix_attempts: 11 }] } }, 'presets.save[0].fix_attempts must be a whole number from 0 to 10, or null'],
    [{ presets: { delete: ['*'] } }, 'presets.delete[0]: This name is not allowed.'],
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

describe('presets', () => {
  const presets = async (options) => (await send('GET', undefined, options)).presets
  const draftOf = async (user, preset) => (await db.pg.query('insert into drafts (user_id, title, posts, rules_preset) values ($1, $2, $3, $4) returning id', [user.id, 'd', '[]', preset])).rows[0].id
  const kept = async (user = alice) => JSON.parse((await rows(user)).find((row) => row.default_key === '@presets').body)

  it('makes a preset that has no rule yet, keeps it, and makes it once', async () => {
    const made = await change({ presets: { save: [{ name: ' X Hebrew ' }] } })
    expect(made).toMatchObject({ status: 200, saved: [], presets: [{ name: 'Default', rules: defaultRules().length, default: true }, { name: 'X Hebrew', rules: 0 }] })
    await change({ presets: { save: [{ name: 'x hebrew' }, { name: 'default' }] } })
    expect(await presets()).toEqual(made.presets)
    expect(await list()).toHaveLength(defaultRules().length)
    expect(await presets({ as: 'bob' })).toEqual([{ name: 'Default', rules: defaultRules().length, default: true }])
  })

  it('a rule that names a new preset makes it, and the list keeps it when the rule leaves', async () => {
    const rule = await make({ presets: ['LinkedIn'] })
    await change({ save: [{ id: rule.id, presets: [] }] })
    expect(await presets()).toEqual([{ name: 'Default', rules: defaultRules().length + 1, default: true }, { name: 'LinkedIn', rules: 0 }])
  })

  it('renames a preset on every rule that names it, after the rules of the same request, and keeps its drafts', async () => {
    const one = await make({ presets: ['X Hebrew', 'LinkedIn'] })
    const two = await make()
    await answer({ id: await draftOf(alice, null) }, alice, one.id)
    const [{ id }] = (await kept()).filter((entry) => entry.name === 'X Hebrew')
    const draft = await draftOf(alice, id)
    const done = await change({ save: [{ id: two.id, version: 1, presets: ['x hebrew'] }], presets: { save: [{ name: 'X עברית', from: 'X HEBREW' }] } })
    expect(done.saved[0]).toMatchObject({ id: two.id, presets: ['X עברית'], version: 2 })
    expect(done.presets.map((entry) => [entry.name, entry.rules])).toEqual([['Default', defaultRules().length], ['X עברית', 2], ['LinkedIn', 1]])
    // A rule that only follows the new name keeps its answers, at its new version: nothing a check reads has changed.
    expect(done.saved.map((rule) => rule.id)).toEqual([two.id, one.id])
    expect(await find(one.id)).toMatchObject({ presets: ['X עברית', 'LinkedIn'], version: 2 })
    expect((await db.pg.query('select rule_ref, rule_version from draft_rule_verdicts')).rows).toEqual([{ rule_ref: one.id, rule_version: 2 }])
    // A save from before the rename would bring the old name back: it is refused.
    expect(await change({ save: [{ id: one.id, version: 1, presets: ['X Hebrew'] }] })).toMatchObject({ status: 412 })
    expect((await db.pg.query('select rules_preset from drafts where id = $1', [draft])).rows[0].rules_preset).toBe(id)
    expect(await change({ presets: { save: [{ name: 'linkedin', from: 'X עברית' }] } })).toMatchObject({ status: 409, code: 'preset_exists' })
    expect(await change({ presets: { save: [{ name: 'Blog', from: 'Nothing' }] } })).toMatchObject({ status: 404 })
  })

  it('gives the default preset another name: the rules that name none are still in it, and one that named it follows', async () => {
    const named = await make({ presets: ['Default', 'LinkedIn'] })
    const done = await change({ presets: { save: [{ name: 'Everything', from: 'default' }] } })
    expect(done.presets).toEqual([{ name: 'Everything', rules: defaultRules().length + 1, default: true }, { name: 'LinkedIn', rules: 1 }])
    expect(await find(named.id)).toMatchObject({ presets: ['Everything', 'LinkedIn'] })
    expect((await list({ search: '?preset=everything' })).map((rule) => rule.id)).toEqual([...defaultRules().map((rule) => rule.id), named.id])
    expect(await send('GET', undefined, { search: '?preset=Default' })).toMatchObject({ status: 400, code: 'unknown_preset' })
    expect(await change({ presets: { save: [{ name: 'LinkedIn', from: 'Everything' }] } })).toMatchObject({ status: 409, code: 'preset_exists' })
    expect(await change({ presets: { delete: ['Everything'] } })).toMatchObject({ status: 400, error: expect.stringContaining('cannot be deleted') })
  })

  it('deletes a preset: its rules stay, one in no other preset is in the default one, and its drafts too', async () => {
    const only = await make({ presets: ['LinkedIn'] })
    const both = await make({ presets: ['LinkedIn', 'X Hebrew'] })
    const [{ id }] = (await kept()).filter((entry) => entry.name === 'LinkedIn')
    const draft = await draftOf(alice, id)
    const done = await change({ presets: { delete: ['linkedin'] } })
    expect(done.presets).toEqual([{ name: 'Default', rules: defaultRules().length + 1, default: true }, { name: 'X Hebrew', rules: 1 }])
    // The rules that lost the preset are in the answer, with their new version.
    expect(done.saved.map((rule) => [rule.id, rule.presets, rule.version])).toEqual([[only.id, [], 2], [both.id, ['X Hebrew'], 2]])
    expect(await find(only.id)).toMatchObject({ presets: [], version: 2 })
    expect(await find(both.id)).toMatchObject({ presets: ['X Hebrew'], version: 2 })
    expect((await db.pg.query('select rules_preset from drafts where id = $1', [draft])).rows[0].rules_preset).toBeNull()
    expect(await change({ presets: { delete: ['LinkedIn'] } })).toMatchObject({ status: 404 })
  })

  it('renames first and deletes after, in one request: the rules follow in the same order', async () => {
    const one = await make({ presets: ['A'] })
    const done = await change({ presets: { save: [{ name: 'B', from: 'A' }], delete: ['B'] } })
    expect(done.presets).toEqual([{ name: 'Default', rules: defaultRules().length + 1, default: true }])
    expect(await find(one.id)).toMatchObject({ presets: [], version: 2 })
    const two = await make({ presets: ['A'] })
    const swapped = await change({ presets: { save: [{ name: 'B', from: 'A' }, { name: 'A' }], delete: ['A'] } })
    expect(swapped.presets.map((entry) => [entry.name, entry.rules])).toEqual([['Default', defaultRules().length + 1], ['B', 1]])
    expect(await find(two.id)).toMatchObject({ presets: ['B'], version: 2 })
  })

  it('takes a rule saved under the new name together with the rename, and refuses a name that another preset had before', async () => {
    const one = await make({ presets: ['Old'] })
    const two = await make()
    await change({ presets: { save: [{ name: 'Taken' }] } })
    const done = await change({ save: [{ id: two.id, presets: ['New'] }], presets: { save: [{ name: 'New', from: 'Old' }] } })
    expect(done.presets.map((entry) => [entry.name, entry.rules])).toEqual([['Default', defaultRules().length], ['New', 2], ['Taken', 0]])
    expect(await find(one.id)).toMatchObject({ presets: ['New'], version: 2 })
    expect(await change({ save: [{ id: two.id, presets: ['Taken'] }], presets: { save: [{ name: 'Taken', from: 'New' }] } })).toMatchObject({ status: 409, code: 'preset_exists' })
  })

  it('keeps a preset from before the list when its last rule leaves it, and does not take it for a new name', async () => {
    const old = (name, position) => db.pg.query('insert into writing_rules (user_id, body, position) values ($1, $2, $3) returning id', [alice.id, JSON.stringify(words({ description: '', scope: 'post', severity: 'warning', examples: [], presets: [name] })), position])
    const { rows: [{ id }] } = await old('L', 1)
    await old('X', 2)
    // Another rule changes while X is renamed to L, which a rule had before: a clash, not a merge.
    expect(await change({ save: [{ id, title: 'New title' }], presets: { save: [{ name: 'L', from: 'X' }] } })).toMatchObject({ status: 409, code: 'preset_exists' })
    // The last rule leaves L and L gets a new name, in one request.
    const done = await change({ save: [{ id, presets: [] }], presets: { save: [{ name: 'M', from: 'L' }] } })
    expect(done.presets.map((entry) => [entry.name, entry.rules])).toEqual([['Default', defaultRules().length + 1], ['M', 0], ['X', 1]])
    const { rows: [{ id: other }] } = await old('K', 3)
    await change({ save: [{ id: other, presets: [] }] })
    expect((await presets()).map((entry) => entry.name)).toEqual(['Default', 'M', 'X', 'K'])
  })

  it('counts a change of presets in the 20 of a request, and stops at 30 presets only when one is added', async () => {
    const names = (from, count) => Array.from({ length: count }, (_, i) => ({ name: `P${from + i}` }))
    expect((await change({ presets: { save: names(0, 21) } })).status).toBe(400)
    expect((await change({ presets: { save: names(0, 20) } })).status).toBe(200)
    expect(await change({ presets: { save: names(20, 10) } })).toMatchObject({ status: 409, code: 'too_many_presets' })
    expect((await change({ presets: { save: names(20, 9) } })).status).toBe(200)
    expect(await presets()).toHaveLength(30)
    expect(await change({ save: [words({ presets: ['One more'] })] })).toMatchObject({ status: 409, code: 'too_many_presets' })
    // More names than the limit, from rules saved before the list was kept: one can still be deleted.
    await db.pg.query("delete from writing_rules where user_id = $1 and default_key = '@presets'", [alice.id])
    for (let at = 0; at < 31; at += 1) await db.pg.query('insert into writing_rules (user_id, body, position) values ($1, $2, $3)', [alice.id, JSON.stringify(words({ description: '', scope: 'post', severity: 'warning', examples: [], presets: [`Old ${at}`] })), at + 1])
    expect(await presets()).toHaveLength(32)
    expect((await change({ presets: { delete: ['Old 0'] } })).status).toBe(200)
    expect(await presets()).toHaveLength(31)
  })
})

describe('the settings of a preset', () => {
  it('keeps a language and a number of fixes on a preset, the default one too, through a rename, and null takes one off', async () => {
    const made = await change({ presets: { save: [{ name: 'X Hebrew', language: ' HE ', fix_attempts: 5 }, { name: 'default', fix_attempts: 0 }] } })
    expect(made.presets).toEqual([{ name: 'Default', rules: expect.any(Number), default: true, fix_attempts: 0 }, { name: 'X Hebrew', rules: 0, language: 'he', fix_attempts: 5 }])
    // A save with only a name changes nothing of an existing preset.
    expect((await change({ presets: { save: [{ name: 'x hebrew' }] } })).presets[1]).toEqual({ name: 'X Hebrew', rules: 0, language: 'he', fix_attempts: 5 })
    const renamed = await change({ presets: { save: [{ name: 'X עברית', from: 'X Hebrew', fix_attempts: null }, { name: 'Main', from: 'Default', language: 'en-GB' }] } })
    expect(renamed.presets).toEqual([{ name: 'Main', rules: expect.any(Number), default: true, language: 'en-gb', fix_attempts: 0 }, { name: 'X עברית', rules: 0, language: 'he' }])
    expect((await send('GET')).presets).toEqual(renamed.presets)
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
    await change({ save: [{ id: one.id, enabled: false }, { id: 'default:voice', title: 'secret-voice' }], presets: { save: [{ name: 'secret-preset' }, { name: 'סודי ראשי', from: 'Default' }] } })
    const stored = await rows()
    // The two own rules, the changed default, and the row of the presets.
    expect(stored).toHaveLength(4)
    expect((await send('GET')).presets.map((entry) => entry.name)).toEqual(['סודי ראשי', 'secret-preset'])
    for (const row of stored) expect(row.body).toMatch(SEALED_RE)
    expect(JSON.stringify(stored)).not.toMatch(/secret|סודי/)
    expect(await find(one.id)).toMatchObject({ title: 'סודי secret-title', enabled: false, version: 2 })
    expect(await find('default:voice')).toMatchObject({ title: 'secret-voice' })

    await db.pg.query('update writing_rules set body = (select body from writing_rules where id = $1) where id = $2', [one.id, two.id])
    expect(await send('GET')).toEqual({ status: 500, error: 'This rule could not be opened' })
  })
})
