// A user's own writing rules (#1053; docs/features/writing-rules.md). Private to the user: every statement filters by the session's user id,
// and another user's rule id is 404. The rule text is user text: sealed with the user's key on write when sealing is on, and bound to the
// row's id. The default rules live in code (src/utils/writingRules/defaults.js): reading merges them in, and a row is written only when
// the user changes one. Such a row's own id is never shown: a default is always `default:<key>`.
// A reset keeps the row, with an empty body, so that the version of the default never goes back to a number that was used before.
import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { CI_USER, requireUser } from '../session.js'
import { readValues, sealerFor } from '../data-keys.js'
import { seal } from '../data-crypto.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { DEFAULT_PRESET, RULE_FIELDS, RULE_LIMITS, RuleFormatError, checkRule, presetNameProblem, presetNamed, presetSettings, presetsOf, rulesFor } from '../../src/utils/writingRules/format.js'
import { defaultKeyOf, defaultRules } from '../../src/utils/writingRules/defaults.js'
import { PatternError, compilePattern } from '../../src/utils/writingRules/pattern.js'
import { judgeOn } from '../judge/jev.js'
import { isUuid } from './drafts.js'

const MAX_CHANGES = 20
const MAX_NAMED = 30 // preset names in an error
const RULES_OFF = 'Writing rules are not turned on for this account.'
const NO_RULE = 'is not a writing rule of this account'
const NO_PRESET = 'is not a preset of this account'
// The presets of an account are one row of writing_rules with this key, which is not the key of a default rule: its body is the sealed
// list [{ id, name }], and { default: true, name } once the default preset has a name of its own. Code from before presets skips the row.
const PRESETS_KEY = '@presets'
const PRESET_KEYS = ['name', 'from', 'language', 'fix_attempts']

// The CI account of the deployed smoke test (server/session.js) gets this one flag as an admin does, and nothing else of an admin: the
// smoke test asks Jev about its own draft on the live app after every deployment (docs/operations/closed-loop.md). To undo: drop the case.
const CI_TOO = `u.github_id = ${Number(CI_USER.id)} and coalesce(ff.audience, 'admin') = 'admin'`
const FLAG = (userId) => `(select case when ${CI_TOO} then coalesce(ff.value, 'off') else ${flagValueSql('off')} end from users u ${flagJoin('writing_rules')} where u.id = ${userId})`
const COLUMNS = ['id', 'default_key', 'enabled', 'body', 'version', 'test_result', 'position']
/** Two columns for a statement: the flag, and every stored rule of a user (`userId` is SQL) for openRules. A rule made later has a higher position. */
export const rulesColumns = (userId) => `${FLAG(userId)} as flag,
  coalesce((select jsonb_agg(jsonb_build_object(${COLUMNS.map((name) => `'${name}', r.${name}`).join(', ')}) order by r.position, r.created_at, r.id)
    from writing_rules r where r.user_id = ${userId}), '[]'::jsonb) as rules`
export const READ_RULES = `select ${rulesColumns('$1')}`
// Held for the whole change, so two changes sent together cannot pass the limit of rules or both write the first row of one default.
export const LOCK_USER = `select ${FLAG('o.id')} as flag from users o where o.id = $1 for no key update`
export const WRITE_RULES = `insert into writing_rules (id, user_id, default_key, enabled, body, version, position)
  select x.id, $1, x.default_key, x.enabled, x.body, x.version, x.position
    from jsonb_to_recordset($2::jsonb) as x(id uuid, default_key text, enabled boolean, body text, version int, position int)
  on conflict (id) do update set enabled = excluded.enabled, body = excluded.body, version = excluded.version, updated_at = now()
    where writing_rules.user_id = excluded.user_id`
const RESET_RULES = `update writing_rules set enabled = true, body = '', version = version + 1, test_result = null, updated_at = now()
  where user_id = $1 and id = any($2::uuid[])`

const bad = (message) => new HttpError(400, message)
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const where = (session, rowId) => ({ userId: session.uid, draftId: '', postId: rowId, field: 'ruleBody' })

export async function rulesSession(request) {
  const session = await requireUser(request)
  if (session.viewAs) throw new HttpError(403, 'Viewing as cannot open writing rules.')
  return session
}

export function refuseUnlessOn(row) {
  if (row?.flag !== 'on') throw new HttpError(403, RULES_OFF, 'writing_rules_off')
}

/** The checked content of a rule (every field of the format), with nothing the server adds. */
const contentOf = (rule) => Object.fromEntries(RULE_FIELDS.map((key) => [key, rule[key]]))

const publicId = (row) => (row.default_key ? `default:${row.default_key}` : row.id)

/**
 * The rules of rows, opened: { rowId, rowVersion, id, default_key, ...content, version, changed, test_result, position }. `run` is the
 * transaction's own query inside one. The row of a default counts what the user did to it, and its version adds the version in code:
 * both only go up, so no number ever stands for two texts.
 */
async function openRows(session, rows, run = query) {
  const code = new Map(defaultRules().map((rule) => [rule.id, rule]))
  const known = rows.filter((row) => row.default_key === null || code.has(publicId(row))) // so not the presets row
  const bodies = await readValues(session, known.map((row) => [row.body, where(session, row.id)]), run)
  return known.map((row, i) => {
    const id = publicId(row)
    const base = { rowId: row.id, rowVersion: row.version, id, default_key: row.default_key, test_result: row.test_result, position: row.position }
    const version = row.version + (code.get(id)?.version ?? 0)
    if (row.body === '') return { ...code.get(id), ...base, version, changed: false }
    // A rule stored before presets has none: it is in the default preset.
    return { ...base, presets: [], ...JSON.parse(bodies[i]), enabled: row.enabled, version, changed: row.default_key !== null }
  })
}

/** Every rule of the user, from the rows of rulesColumns: the defaults first, each as the user changed it, then the user's own. */
export async function openRules(session, rows, run = query) {
  const stored = await openRows(session, rows, run)
  return [...defaultRules().map((rule) => stored.find((one) => one.id === rule.id) ?? rule), ...stored.filter((rule) => rule.default_key === null)]
}

/** The stored presets of the user, from the rows of rulesColumns: [{ id, name }] and at most one { default: true, name }. */
export async function openPresets(session, rows, run = query) {
  const row = rows.find((one) => one.default_key === PRESETS_KEY)
  if (!row || row.body === '') return []
  return JSON.parse((await readValues(session, [[row.body, where(session, row.id)]], run))[0])
}

/**
 * The preset a caller named, or the default one without a name: { preset, list, rules }, where `list` is every preset (presetsOf) and
 * `rules` are those of the preset. A name that is not a preset is a 400 that lists the names.
 */
export function presetRules(rules, kept, preset) {
  if (preset !== undefined && (typeof preset !== 'string' || preset.trim() === '')) throw bad('preset must be the name of a preset')
  const list = presetsOf(rules, kept)
  const chosen = preset === undefined ? list[0] : presetNamed(list, preset.trim())
  if (chosen) return { preset: chosen, list, rules: rulesFor(rules, chosen.name, list[0].name) }
  const names = list.map((one) => one.name)
  const more = names.length > MAX_NAMED ? `; and ${names.length - MAX_NAMED} more` : ''
  throw new HttpError(400, `preset must be one of: ${names.slice(0, MAX_NAMED).join('; ')}${more}`, 'unknown_preset')
}

/** A preset as the API shows it. */
const shownPreset = ({ name, rules, default: main, language, fix_attempts: attempts }) => ({
  name, rules, ...(main ? { default: true } : {}), ...(language ? { language } : {}), ...(attempts === undefined ? {} : { fix_attempts: attempts })
})

/** A rule as the API shows it. `changed` is true for a default the user changed, which can then be reset. */
function shown(rule, withExamples) {
  const { examples, ...content } = contentOf(rule)
  const count = (expect) => examples.filter((one) => one.expect === expect).length
  return {
    id: rule.id, default_key: rule.default_key, ...content, example_counts: { pass: count('pass'), fail: count('fail') }, ...(withExamples ? { examples } : {}),
    version: rule.version, changed: rule.changed === true, test_result: rule.test_result ?? null
  }
}

const wantsExamples = (url) => url.searchParams.get('examples') === '1'

/** GET /api/writing-rules */
async function listRules({ request, url }) {
  const session = await rulesSession(request)
  const { rows } = await query(READ_RULES, [session.uid])
  refuseUnlessOn(rows[0])
  const rules = await openRules(session, rows[0].rules)
  const kept = await openPresets(session, rows[0].rules)
  const preset = url.searchParams.get('preset') ?? undefined
  const chosen = preset === undefined ? rules : presetRules(rules, kept, preset).rules
  return json({ rules: chosen.map((rule) => shown(rule, wantsExamples(url))), presets: presetsOf(rules, kept).map(shownPreset), judge_on: judgeOn() })
}

// ---- Changing rules ----------------------------------------------------------------------------------------------

/** The id of an item as the server knows it (a uuid in lower case), or a 400 that names the item. */
function checkedId(id, item) {
  if (typeof id !== 'string' || !(isUuid(id) || defaultKeyOf(id))) throw bad(`${item} must be the id of a writing rule`)
  return defaultKeyOf(id) ? id : id.toLowerCase()
}

/** The name of a preset in a request, trimmed, or a 400 that names the item. */
function checkedName(name, item) {
  const problem = typeof name === 'string' ? presetNameProblem(name.trim(), []) : 'must be a name'
  if (problem) throw bad(`${item}: ${typeof name === 'string' ? problem : 'must be the name of a preset'}`)
  return name.trim()
}

/** The settings of a preset in a request (presetSettings), or a 400 that names the item. */
function checkedSettings(one, item) {
  try {
    return presetSettings(one)
  } catch (error) {
    if (error instanceof RuleFormatError) throw bad(`${item}.${error.message}`)
    throw error
  }
}

/** { save: [{ item, name, from?, settings }], remove: [{ item, name }] } of `presets` in a body: presets to make, to rename (`from`), to set and to delete. */
function checkedPresets(value = {}) {
  if (!isObject(value) || Object.keys(value).some((key) => key !== 'save' && key !== 'delete')) throw bad('presets takes only save and delete')
  const { save = [], delete: remove = [] } = value
  if (!Array.isArray(save) || !Array.isArray(remove)) throw bad('presets.save and presets.delete must be lists')
  return {
    save: save.map((one, i) => {
      const item = `presets.save[${i}]`
      if (!isObject(one) || Object.keys(one).some((key) => !PRESET_KEYS.includes(key))) throw bad(`${item} takes only ${PRESET_KEYS.join(', ')}`)
      return { item, name: checkedName(one.name, `${item}.name`), ...(one.from === undefined ? {} : { from: checkedName(one.from, `${item}.from`) }), settings: checkedSettings(one, item) }
    }),
    remove: remove.map((name, i) => ({ item: `presets.delete[${i}]`, name: checkedName(name, `presets.delete[${i}]`) }))
  }
}

/** { save: [{ item, id?, version?, fields }], remove: [{ item, id }], presets } of a body. `item` is the place in the request, for errors. */
function checkedChanges(body) {
  if (!isObject(body)) throw bad('Body must be a JSON object')
  const unknown = Object.keys(body).find((key) => key !== 'save' && key !== 'delete' && key !== 'presets')
  if (unknown !== undefined) throw bad('Body takes only save, delete and presets')
  const { save = [], delete: remove = [] } = body
  if (!Array.isArray(save) || !Array.isArray(remove)) throw bad('save and delete must be lists')
  const presets = checkedPresets(body.presets)
  const count = save.length + remove.length + presets.save.length + presets.remove.length
  if (count < 1 || count > MAX_CHANGES) throw bad(`Send 1 to ${MAX_CHANGES} changes in save, delete and presets together`)
  const changes = {
    presets,
    save: save.map((rule, i) => {
      const item = `save[${i}]`
      if (!isObject(rule)) throw bad(`${item} must be an object`)
      const { id, version, ...fields } = rule
      if (version !== undefined && (id === undefined || !Number.isInteger(version))) throw bad(`${item}.version must be the whole number you read, with the id of the rule`)
      return { item, id: id === undefined ? undefined : checkedId(id, `${item}.id`), version, fields }
    }),
    remove: remove.map((id, i) => ({ item: `delete[${i}]`, id: checkedId(id, `delete[${i}]`) }))
  }
  const seen = new Set()
  for (const { item, id } of [...changes.save, ...changes.remove]) {
    if (id !== undefined && seen.has(id)) throw bad(`${item} names a rule that is already in this request`)
    seen.add(id)
  }
  return changes
}

/** The new content of a rule, or a 400 that names the item and the field. */
function checkedContent({ item, fields }, current) {
  try {
    const rule = checkRule(fields, current)
    if (rule.config.matcher === 'regex') compilePattern(rule.config.pattern, rule.config.ignore_case)
    return rule
  } catch (error) {
    if (error instanceof RuleFormatError) throw bad(`${item}: ${error.message}`)
    if (error instanceof PatternError) throw bad(`${item}: config.pattern cannot be used: ${error.message}`)
    throw error
  }
}

/** The caller's key to seal with, or null. The key error of data-keys.js speaks of drafts. */
export async function ruleSealer(session) {
  try {
    return await sealerFor(session)
  } catch (error) {
    throw error instanceof HttpError && error.status === 503 ? new HttpError(503, 'Rules are briefly unavailable') : error
  }
}

/** The rule as it will be after one save: with `write` true when a row has to be written. An unchanged rule keeps its version. */
function nextRule(change, known, position) {
  const current = change.id === undefined ? undefined : known.get(change.id)
  if (change.id !== undefined && !current) throw new HttpError(404, `${change.item}.id ${NO_RULE}`)
  if (change.version !== undefined && change.version !== current.version) {
    throw new HttpError(412, `${change.item}: this rule changed since you read it. It is now version ${current.version}: read it again.`, 'rule_changed')
  }
  const content = checkedContent(change, current)
  if (!current) {
    const id = crypto.randomUUID()
    return { rowId: id, rowVersion: 1, id, default_key: null, ...content, version: 1, position, write: true }
  }
  if (JSON.stringify(content) === JSON.stringify(contentOf(current))) return current
  return {
    ...current, rowId: current.rowId ?? crypto.randomUUID(), rowVersion: (current.rowVersion ?? 0) + 1, position: current.position ?? 0,
    ...content, version: current.version + 1, changed: current.default_key !== null, write: true
  }
}

/** The row of a rule, its text sealed for this user and this row when sealing is on. */
async function rowOf(session, sealer, rule) {
  const { enabled, ...rest } = contentOf(rule)
  const body = JSON.stringify(rest)
  return {
    id: rule.rowId, default_key: rule.default_key, enabled, version: rule.rowVersion, position: rule.position,
    body: sealer ? await seal(sealer, where(session, rule.rowId), body) : body
  }
}

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase()

/**
 * The stored presets after the changes of a request, and what they do to rules: { renamed: [[from, name]], gone: [name], goneIds }.
 * Changes `list`, which is the stored list with every name a rule has; the default preset is its entry with `default`, or none.
 * `fresh` are the entries that only a rule of this request made: a rename to such a name takes its place.
 */
function nextPresets(list, { save, remove }, fresh) {
  const main = () => list.find((one) => one.default)?.name ?? DEFAULT_PRESET
  const find = (name) => (sameName(name, main()) ? (list.find((one) => one.default) ?? { default: true, name: main(), unsaved: true }) : presetNamed(list.filter((one) => !one.default), name))
  const renamed = []
  const gone = []
  const goneIds = []
  // A setting is kept on the entry of the preset; null takes it off. The default preset gets an entry when it first has one.
  const set = (entry, settings) => {
    if (Object.keys(settings).length === 0) return
    const kept = entry.unsaved ? { default: true, name: entry.name } : entry
    if (entry.unsaved) list.unshift(kept)
    for (const [key, value] of Object.entries(settings)) {
      if (value === null) delete kept[key]
      else kept[key] = value
    }
  }
  for (const { item, name, from, settings } of save) {
    if (from === undefined) {
      if (!find(name)) list.push({ id: crypto.randomUUID(), name })
      set(find(name), settings)
      continue
    }
    const entry = find(from)
    if (!entry) throw new HttpError(404, `${item}.from ${NO_PRESET}`)
    const other = find(name)
    if (other && fresh.includes(other)) list.splice(list.indexOf(other), 1)
    else if (other && other !== entry && !(other.unsaved && entry.default)) throw new HttpError(409, `${item}: a preset named ${name} exists`, 'preset_exists')
    if (entry.unsaved) list.unshift({ default: true, name })
    else entry.name = name
    renamed.push([from, name])
    set(find(name), settings)
  }
  for (const { item, name } of remove) {
    const entry = find(name)
    if (!entry) throw new HttpError(404, `${item} ${NO_PRESET}`)
    if (entry.default) throw bad(`${item}: the default preset cannot be deleted. Give it another name instead.`)
    list.splice(list.indexOf(entry), 1)
    gone.push(name)
    goneIds.push(entry.id)
  }
  return { renamed, gone, goneIds }
}

const unique = (names) => names.filter((name, i) => names.findIndex((other) => sameName(other, name)) === i)
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The stored presets after a request, and their ids that are gone. `after` has every rule the request opened, by id, as the saves
 * left it, and `next` the saved ones: a name that a saved rule has is kept in the list, and a rule that names a preset which the
 * request renames or deletes is changed in both, and written. The request renames first and deletes after, so the rules do too.
 * Every such rule gets a new version, so a save from before the change is refused. One that only follows a new name keeps its
 * answers (`carried`): nothing a check reads has changed.
 */
function applyPresets(before, presets, after, next, was) {
  const onPresets = presets.save.length + presets.remove.length > 0
  const list = before.map((one) => ({ ...one }))
  const isMain = (name) => sameName(name, DEFAULT_PRESET) && !list.some((one) => one.default)
  const namesOf = (rules) => rules.flatMap((rule) => rule.presets ?? [])
  const keep = (name) => !presetNamed(list, name) && !isMain(name) && list.push({ id: crypto.randomUUID(), name })
  // First the names the opened rules had before the request, from before the list was kept: such a preset stays when its last rule
  // leaves it. A name still missing after that is one this request made.
  for (const name of namesOf(was)) keep(name)
  const fresh = namesOf(onPresets ? [...after.values()] : next).filter(keep).map((name) => presetNamed(list, name))
  const stored = list.filter((one) => !one.default).length
  const { renamed, gone, goneIds } = nextPresets(list, presets, fresh)
  // Refused only when the request adds a preset: an account with more names than the limit, from before, can still delete one.
  const now = list.filter((one) => !one.default).length
  if (now + 1 > RULE_LIMITS.accountPresets && (now > stored || fresh.length > 0)) throw new HttpError(409, `An account can have ${RULE_LIMITS.accountPresets} presets. Delete some first.`, 'too_many_presets')
  for (const rule of onPresets ? [...after.values()] : []) {
    const had = rule.presets ?? []
    const followed = had.map((name) => renamed.reduce((at, [from, to]) => (sameName(at, from) ? to : at), name))
    const names = unique(followed.filter((name) => !gone.some((one) => sameName(one, name))))
    if (sameList(names, had)) continue
    const moved = rule.write ? { ...rule, presets: names } : {
      ...rule, rowId: rule.rowId ?? crypto.randomUUID(), rowVersion: (rule.rowVersion ?? 0) + 1, position: rule.position ?? 0,
      presets: names, version: rule.version + 1, changed: rule.default_key !== null, write: true, moved: true, carried: names.length === had.length ? rule.version : undefined
    }
    after.set(rule.id, moved)
    if (next.includes(rule)) next[next.indexOf(rule)] = moved
  }
  return { list, goneIds }
}

/** The row that keeps the presets of an account, sealed like a rule. */
export async function presetsRow(session, sealer, keptRow, list) {
  const id = keptRow?.id ?? crypto.randomUUID()
  const body = JSON.stringify(list)
  return { id, default_key: PRESETS_KEY, enabled: true, version: (keptRow?.version ?? 0) + 1, position: 0, body: sealer ? await seal(sealer, where(session, id), body) : body }
}

/** PATCH /api/writing-rules with { save: [rule], delete: [id], presets: { save: [{ name, from? }], delete: [name] } }: all of it or nothing. */
async function changeRules({ request, url }) {
  const session = await rulesSession(request)
  const changes = checkedChanges(await readJson(request))
  const onPresets = changes.presets.save.length + changes.presets.remove.length > 0
  // Before the transaction, which holds the pool's one connection (as in server/routes/marks.js).
  const sealer = await ruleSealer(session)
  const { saved, deleted, reset, presets } = await transaction(async (q) => {
    refuseUnlessOn((await q(LOCK_USER, [session.uid])).rows[0])
    const { rows } = await q(`select ${COLUMNS.join(', ')} from writing_rules where user_id = $1`, [session.uid])
    const wanted = new Set([...changes.save, ...changes.remove].map((change) => change.id))
    // A change of presets can touch any rule that names one, so then every rule is opened.
    const stored = await openRows(session, rows.filter((row) => onPresets || wanted.has(publicId(row))), q)
    const known = new Map([...defaultRules(), ...stored].map((rule) => [rule.id, rule]))

    for (const { item, id } of changes.remove) if (!known.has(id)) throw new HttpError(404, `${item} ${NO_RULE}`)
    const last = Math.max(0, ...rows.map((row) => row.position))
    const next = changes.save.map((change, i) => nextRule(change, known, last + 1 + i))
    const removed = changes.remove.map(({ id }) => known.get(id))
    const own = (rules) => rules.filter((rule) => rule.default_key === null).length
    const made = changes.save.filter((change) => change.id === undefined).length
    if (made > 0 && own(rows) + made - own(removed) > RULE_LIMITS.rules) throw new HttpError(409, `An account can have ${RULE_LIMITS.rules} writing rules of its own. Delete some first.`, 'too_many')

    const after = new Map([...known].filter(([id]) => !removed.some((rule) => rule.id === id)))
    for (const rule of next) after.set(rule.id, rule)
    const keptRow = rows.find((row) => row.default_key === PRESETS_KEY)
    const before = await openPresets(session, rows, q)
    const { list, goneIds } = applyPresets(before, changes.presets, after, next, [...known.values()])

    const isDefault = (rule) => rule.default_key !== null
    const gone = removed.filter((rule) => !isDefault(rule))
    const undone = removed.filter((rule) => rule.changed)
    const written = [...after.values()].filter((rule) => rule.write)
    if (gone.length > 0) await q('delete from writing_rules where user_id = $1 and id = any($2::uuid[])', [session.uid, gone.map((rule) => rule.rowId)])
    if (undone.length > 0) await q(RESET_RULES, [session.uid, undone.map((rule) => rule.rowId)])
    const rowsToWrite = await Promise.all(written.map((rule) => rowOf(session, sealer, rule)))
    if (JSON.stringify(list) !== JSON.stringify(before)) rowsToWrite.push(await presetsRow(session, sealer, keptRow, list))
    if (rowsToWrite.length > 0) await q(WRITE_RULES, [session.uid, JSON.stringify(rowsToWrite)])
    // A draft of a deleted preset is of the default one again.
    if (goneIds.length > 0) await q('update drafts set rules_preset = null where user_id = $1 and rules_preset = any($2::uuid[])', [session.uid, goneIds])
    // An answer was given for the rule as it was.
    // The answers of a rule that only followed a new name of its preset go on to its new version.
    const carried = written.filter((rule) => rule.carried !== undefined)
    if (carried.length > 0) {
      await q(`update draft_rule_verdicts v set rule_version = x.now from jsonb_to_recordset($2::jsonb) as x(ref text, was int, now int)
        where v.user_id = $1 and v.rule_ref = x.ref and v.rule_version = x.was`, [session.uid, JSON.stringify(carried.map((rule) => ({ ref: rule.id, was: rule.carried, now: rule.version })))])
    }
    const outdated = [...gone, ...undone, ...written.filter((rule) => rule.carried === undefined)].map((rule) => rule.id)
    if (outdated.length > 0) await q('delete from draft_rule_verdicts where user_id = $1 and rule_ref = any($2::text[])', [session.uid, outdated])
    const code = new Map(defaultRules().map((rule) => [rule.id, rule]))
    return {
      // With the rules that a change of presets reached: their version went up too.
      saved: [...next, ...[...after.values()].filter((rule) => rule.moved && !next.includes(rule))],
      deleted: gone.map((rule) => rule.id),
      reset: removed.filter(isDefault).map((rule) => ({ ...code.get(rule.id), version: rule.version + Number(rule.changed === true) })),
      // Every rule was opened only for a change of presets: then the answer has the presets as they are now.
      presets: onPresets ? presetsOf([...after.values(), ...removed.filter(isDefault).map((rule) => code.get(rule.id))], list).map(shownPreset) : undefined
    }
  })
  const show = (rule) => shown(rule, wantsExamples(url))
  return json({ saved: saved.map(show), deleted, reset: reset.map(show), ...(presets ? { presets } : {}) })
}

export const writingRuleRoutes = [
  { method: 'GET', path: '/writing-rules', handler: listRules, ci: true },
  { method: 'PATCH', path: '/writing-rules', handler: changeRules, ci: true }
]
