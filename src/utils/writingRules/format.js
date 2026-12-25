// The format of a writing rule (#1053): one definition for the server (REST, and MCP through it) and the browser.
// A rule is mechanical (`deterministic`: the app checks it) or a question (`llm_eval`: an AI answers it). checkRule() is the only way
// in: it returns the rule with every field in place, or throws a RuleFormatError whose message says which field is wrong and why.
// Whether a `regex` pattern compiles is the pattern engine's answer, not this file's.

export const RULE_LIMITS = {
  rules: 100,
  title: 120,
  description: 1000,
  category: 40,
  question: 2000,
  words: 200,
  word: 100,
  pattern: 500,
  markers: 20,
  marker: 20,
  number: 100_000,
  examples: 20,
  examplePosts: 25,
  examplePost: 2000,
  openMarks: 100,
  presets: 5,
  preset: 40,
  accountPresets: 30,
  bytes: 32 * 1024
}

export const CATEGORIES = ['vocabulary', 'formatting', 'structure', 'voice', 'sources_media', 'workflow']
export const SCOPES = ['post', 'thread', 'first_post', 'second_post', 'last_post']
export const CHECK_TYPES = ['deterministic', 'llm_eval']
export const SEVERITIES = ['error', 'warning']

/** A rule that does not fit the format. `field` is the path of the wrong value, for example `examples[2].posts`. */
export class RuleFormatError extends Error {
  constructor(field, problem) {
    super(`${field} ${problem}`)
    this.name = 'RuleFormatError'
    this.field = field
  }
}

const fail = (field, problem) => {
  throw new RuleFormatError(field, problem)
}
/** The value, or `other` when it was not sent. null is a wrong value and stays, so it can never reset a stored field. */
const orElse = (value, other) => (value === undefined ? other : value)
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function objectOf(value, field, keys) {
  if (!isObject(value)) fail(field, 'must be an object')
  const unknown = Object.keys(value).find((key) => !keys.includes(key))
  if (unknown !== undefined) fail(field, `has an unknown field: ${unknown.slice(0, 40)}. Allowed: ${keys.join(', ')}`)
  return value
}

function text(value, field, max) {
  if (typeof value !== 'string' || value.length > max) fail(field, `must be text of at most ${max} characters`)
  return value
}

function filled(value, field, max) {
  if (typeof value !== 'string' || value.trim() === '' || value.trim().length > max) fail(field, `must be text of 1 to ${max} characters`)
  return value.trim()
}

function oneOf(value, field, allowed) {
  if (!allowed.includes(value)) fail(field, `must be one of ${allowed.join(', ')}`)
  return value
}

function flag(value, field) {
  if (typeof value !== 'boolean') fail(field, 'must be true or false')
  return value
}

function whole(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail(field, `must be a whole number from ${min} to ${max}`)
  return value
}

function listOf(value, field, max, item, min = 0) {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail(field, `must be a list of ${min} to ${max} items`)
  return value.map((one, i) => item(one, `${field}[${i}]`))
}

const phrases = (value, field, max, length) => [...new Set(listOf(value, field, max, (one, at) => filled(one, at, length), 1))]
const number = (value, field) => whole(value, field, 1, RULE_LIMITS.number)

// The value each `assert` of a `structure` rule takes, by the name of its config field. An assert that is not here takes none.
const ASSERT_VALUES = {
  bullet_style: { marker: (value, field) => filled(value, field, RULE_LIMITS.marker) },
  continuation_marker: {
    markers: (value, field) => phrases(value, field, RULE_LIMITS.markers, RULE_LIMITS.marker),
    presence: (value, field) => oneOf(value, field, ['required', 'forbidden'])
  },
  min_posts: { value: number },
  max_posts: { value: number },
  max_lines: { value: number }
}
export const ASSERTS = ['no_empty_posts', 'no_bare_domains', 'no_image_with_quote', 'no_open_marks', ...Object.keys(ASSERT_VALUES)]
// These count the posts of the whole thread, so no other scope makes sense.
const THREAD_ASSERTS = ['min_posts', 'max_posts']

const MATCHER_CONFIG = {
  banned_words: (config) => {
    objectOf(config, 'config', ['matcher', 'words', 'match', 'hebrew_prefixes'])
    return {
      matcher: 'banned_words',
      words: phrases(config.words, 'config.words', RULE_LIMITS.words, RULE_LIMITS.word),
      match: oneOf(orElse(config.match, 'word'), 'config.match', ['word', 'part']),
      hebrew_prefixes: flag(orElse(config.hebrew_prefixes, false), 'config.hebrew_prefixes')
    }
  },
  regex: (config) => {
    objectOf(config, 'config', ['matcher', 'pattern', 'ignore_case', 'must'])
    // Not trimmed: a space at either end of a pattern has a meaning.
    if (config.pattern === '') fail('config.pattern', 'must not be empty')
    return {
      matcher: 'regex',
      pattern: text(config.pattern, 'config.pattern', RULE_LIMITS.pattern),
      ignore_case: flag(orElse(config.ignore_case, false), 'config.ignore_case'),
      must: oneOf(orElse(config.must, 'not_match'), 'config.must', ['not_match', 'match'])
    }
  },
  max_length: (config) => {
    objectOf(config, 'config', ['matcher', 'max'])
    return { matcher: 'max_length', max: number(config.max, 'config.max') }
  },
  structure: (config) => {
    const assert = oneOf(config.assert, 'config.assert', ASSERTS)
    const values = ASSERT_VALUES[assert] ?? {}
    objectOf(config, 'config', ['matcher', 'assert', ...Object.keys(values)])
    return { matcher: 'structure', assert, ...Object.fromEntries(Object.entries(values).map(([key, check]) => [key, check(config[key], `config.${key}`)])) }
  }
}
export const MATCHERS = Object.keys(MATCHER_CONFIG)

function checkConfig(checkType, config) {
  if (!isObject(config)) fail('config', 'must be an object')
  if (checkType === 'llm_eval') {
    objectOf(config, 'config', ['question'])
    return { question: filled(config.question, 'config.question', RULE_LIMITS.question) }
  }
  return MATCHER_CONFIG[oneOf(config.matcher, 'config.matcher', MATCHERS)](config)
}

function checkExample(value, field, assert) {
  objectOf(value, field, ['expect', 'posts', ...(assert === 'no_open_marks' ? ['open_marks'] : [])])
  const expect = oneOf(value.expect, `${field}.expect`, ['pass', 'fail'])
  if (assert === 'no_image_with_quote' && expect === 'fail') fail(`${field}.expect`, 'must be pass: an example holds text only, so it cannot show an image next to a quoted post')
  return {
    expect,
    posts: listOf(value.posts, `${field}.posts`, RULE_LIMITS.examplePosts, (post, at) => text(post, at, RULE_LIMITS.examplePost), 1),
    ...(assert === 'no_open_marks' ? { open_marks: whole(orElse(value.open_marks, 0), `${field}.open_marks`, 0, RULE_LIMITS.openMarks) } : {})
  }
}

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase()

/** The presets of a rule, by name. Names differ by more than their case. None: the rule is in the default preset. */
function checkPresets(value) {
  const names = listOf(value, 'presets', RULE_LIMITS.presets, (one, at) => filled(one, at, RULE_LIMITS.preset))
  if (names.some((name) => /[\r\n]/.test(name))) fail('presets', 'must be names of one line')
  if (names.includes('*')) fail('presets', 'cannot name *: leave it empty for a rule of the default preset')
  return names.filter((name, i) => names.findIndex((other) => sameName(other, name)) === i)
}

/** The name of the default preset until the user gives it another. */
export const DEFAULT_PRESET = 'Default'

/**
 * Whether a rule is in a preset. A rule lists the presets it is in by name; a rule that lists none is in the default preset, and so
 * is one that names it. `main` is the name of the default preset.
 */
export function inPreset(rule, preset, main = DEFAULT_PRESET) {
  const names = rule.presets ?? []
  return names.some((name) => sameName(name, preset)) || (names.length === 0 && sameName(preset, main))
}

/** A rule that is in the default preset and in no other: it cannot leave it, because a rule is always in a preset. */
export const onlyInDefault = (rule, main = DEFAULT_PRESET) => (rule.presets ?? []).every((name) => sameName(name, main))

/** The rules of one preset, and of no other. Without `preset`: those of the default preset, whose name is `main`. */
export function rulesFor(rules, preset, main = DEFAULT_PRESET) {
  return rules.filter((rule) => inPreset(rule, preset ?? main, main))
}

/**
 * The presets of an account, the default one first, each with how many rules it has: `{ name, rules, default?, id? }`. `kept` is the
 * stored list. A name that only a rule has, from before presets were stored, comes last.
 */
export function presetsOf(rules, kept = []) {
  const main = { name: DEFAULT_PRESET, ...kept.find((one) => one.default), default: true }
  const list = [main, ...kept.filter((one) => !one.default)]
  for (const name of rules.flatMap((rule) => rule.presets ?? [])) if (!list.some((one) => sameName(one.name, name))) list.push({ name })
  return list.map((one) => ({ ...one, rules: rulesFor(rules, one.name, main.name).length }))
}

/** The preset of a list with this name, compared without case. */
export const presetNamed = (list, name) => list.find((one) => sameName(one.name, name))

/**
 * What to save so that the rules in `ids`, and only those, are in the preset `name`. A rule that already has it right is left out, and
 * so is one that is only in the default preset (`main`) and would leave it. The other presets of a rule stay.
 */
export function presetChanges(rules, { name, ids, main = DEFAULT_PRESET }) {
  return rules.flatMap((rule) => {
    const now = rule.presets ?? []
    const isIn = inPreset(rule, name, main)
    if (ids.includes(rule.id) === isIn) return []
    if (isIn && onlyInDefault(rule, main)) return []
    return [{ id: rule.id, version: rule.version, presets: isIn ? now.filter((one) => !sameName(one, name)) : [...now, name] }]
  })
}

/** What is wrong with a new name for a preset, or null. `taken`: the names of the other presets. */
export function presetNameProblem(name, taken) {
  if (name === '') return 'Give the preset a name.'
  if (name.length > RULE_LIMITS.preset) return `A name is at most ${RULE_LIMITS.preset} characters.`
  if (name === '*' || /[\r\n]/.test(name)) return 'This name is not allowed.'
  if (taken.some((one) => sameName(one, name))) return 'A preset with this name exists. Open that one to change it.'
  return null
}

/** How many times an AI app fixes a draft and checks it again when the preset does not say. */
export const DEFAULT_FIX_ATTEMPTS = 3
export const MAX_FIX_ATTEMPTS = 10
const LANGUAGE = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/

/**
 * The settings of a preset in a request: `language`, a language tag such as he or en-GB that the writing is in, and `fix_attempts`,
 * how many times an AI app fixes a draft and checks it again (0: it only reports). Only the keys that were sent; null takes one off.
 */
export function presetSettings({ language, fix_attempts: attempts }) {
  const out = {}
  if (language !== undefined) {
    const tag = typeof language === 'string' ? language.trim().toLowerCase() : language
    if (tag !== null && !(typeof tag === 'string' && LANGUAGE.test(tag))) fail('language', 'must be a language tag such as he or en, or null')
    out.language = tag
  }
  if (attempts !== undefined) {
    if (attempts !== null && !(Number.isInteger(attempts) && attempts >= 0 && attempts <= MAX_FIX_ATTEMPTS)) fail('fix_attempts', `must be a whole number from 0 to ${MAX_FIX_ATTEMPTS}, or null`)
    out.fix_attempts = attempts
  }
  return out
}

/** The content of a rule: what a user writes. The server adds id, default_key and version. */
export const RULE_FIELDS = ['title', 'description', 'enabled', 'category', 'presets', 'scope', 'check_type', 'severity', 'config', 'examples']

/**
 * The checked content of a rule: every field of RULE_FIELDS, with the defaults filled in. `input` holds the fields to set; `current`, when
 * given, is the stored rule, whose other fields stay. `config` and `examples` are replaced whole. An id, a version and a default_key
 * are not content: the caller takes them off first.
 */
export function checkRule(input, current) {
  objectOf(input, 'rule', RULE_FIELDS)
  const kept = current ? Object.fromEntries(RULE_FIELDS.map((key) => [key, current[key]])) : {}
  const all = { ...kept, ...input }
  const checkType = oneOf(all.check_type, 'check_type', CHECK_TYPES)
  const config = checkConfig(checkType, all.config)
  const threadOnly = THREAD_ASSERTS.includes(config.assert)
  const rule = {
    title: filled(all.title, 'title', RULE_LIMITS.title),
    description: text(orElse(all.description, ''), 'description', RULE_LIMITS.description),
    enabled: flag(orElse(all.enabled, true), 'enabled'),
    category: filled(all.category, 'category', RULE_LIMITS.category),
    presets: checkPresets(orElse(all.presets, [])),
    scope: oneOf(orElse(all.scope, threadOnly ? 'thread' : 'post'), 'scope', SCOPES),
    check_type: checkType,
    severity: oneOf(orElse(all.severity, 'warning'), 'severity', SEVERITIES),
    config,
    examples: listOf(orElse(all.examples, []), 'examples', RULE_LIMITS.examples, (one, at) => checkExample(one, at, config.assert))
  }
  if (threadOnly && rule.scope !== 'thread') fail('scope', `must be thread for ${config.assert}`)
  if (new TextEncoder().encode(JSON.stringify(rule)).length > RULE_LIMITS.bytes) fail('rule', `must be at most ${RULE_LIMITS.bytes / 1024} KB`)
  return rule
}
