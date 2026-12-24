// The rule form of /settings/rules (#1053 Task 6): a rule as the fields a person types, and back. The rules themselves are in format.js.
import { CATEGORIES, SCOPES } from './format.js'

export const AI = 'llm_eval'
const APP = 'deterministic'
/** Starts with a space, so no real category, which is trimmed, can equal it. */
export const NEW_CATEGORY = ' new'

export const CHECKERS = [{ value: APP, label: 'The app' }, { value: AI, label: 'An AI' }]
export const LEVELS = [{ value: 'warning', label: 'Warning' }, { value: 'error', label: 'Error' }]
export const EXPECTS = [{ value: 'pass', label: 'Should pass' }, { value: 'fail', label: 'Should fail' }]
export const MUSTS = [{ value: 'not_match', label: 'It matches' }, { value: 'match', label: 'It does not match' }]
export const PRESENCES = [{ value: 'required', label: 'Every post needs one' }, { value: 'forbidden', label: 'No post may have one' }]

const SCOPE_LABELS = { post: 'Every post', thread: 'The whole thread', first_post: 'The first post', second_post: 'The second post', last_post: 'The last post' }
export const SCOPE_OPTIONS = SCOPES.map((value) => ({ value, label: SCOPE_LABELS[value] }))

const CATEGORY_LABELS = { vocabulary: 'Vocabulary', formatting: 'Formatting', structure: 'Structure', voice: 'Voice', sources_media: 'Sources and media', workflow: 'Workflow' }
export const categoryLabel = (category) => (Object.hasOwn(CATEGORY_LABELS, category) ? CATEGORY_LABELS[category] : category)

/** The categories in use, the app's own first, then the user's in the order they appear. */
export const categoriesOf = (rules) => [...new Set([...CATEGORIES, ...rules.map((rule) => rule.category)])]

// What the app can check: a matcher, or an assert of `structure`.
export const CHECKS = [
  { value: 'banned_words', label: 'Words to avoid' },
  { value: 'max_length', label: 'Longest post' },
  { value: 'max_lines', label: 'Most lines in a post' },
  { value: 'min_posts', label: 'Fewest posts in a thread' },
  { value: 'max_posts', label: 'Most posts in a thread' },
  { value: 'no_empty_posts', label: 'No empty posts' },
  { value: 'no_bare_domains', label: 'No links without https' },
  { value: 'no_image_with_quote', label: 'No image next to a quoted post' },
  { value: 'no_open_marks', label: 'No open marks' },
  { value: 'bullet_style', label: 'One bullet style' },
  { value: 'continuation_marker', label: 'Continuation marker' },
  { value: 'regex', label: 'Pattern (regular expression)' }
]
/** The label of the one number a check takes, and the config field that holds it. */
export const NUMBERS = {
  max_length: { label: 'Characters', key: 'max' },
  max_lines: { label: 'Lines', key: 'value' },
  min_posts: { label: 'Posts', key: 'value' },
  max_posts: { label: 'Posts', key: 'value' }
}
/** These count the whole thread, so the form asks for no scope. */
export const countsThread = (form) => form.checker === APP && (form.check === 'min_posts' || form.check === 'max_posts')
export const hasMarks = (form) => form.checker === APP && form.check === 'no_open_marks'

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean)
const asLines = (items) => items.map((item) => item.replace(/\s*\n\s*/g, ' ')).join('\n')
// A list nobody edited is saved as it was stored: a line break inside an item shows as a space.
const listOf = (form, key) => (form.stored[key] && asLines(form.stored[key]) === form[key] ? form.stored[key] : lines(form[key]))

let made = 0
const newKey = () => (made += 1)
export const newPost = (text = '') => ({ key: newKey(), text })
export const newExample = ({ expect = 'pass', posts = [''], open_marks = 0 } = {}) => ({ key: newKey(), expect, posts: posts.map((text) => newPost(text)), marks: String(open_marks) })

const EMPTY = {
  title: '', description: '', checker: APP, scope: 'post', severity: 'warning', category: 'vocabulary', newCategory: '', presets: '',
  check: 'banned_words', question: '', words: '', part: false, prefixes: false, number: '', marker: '', markers: '', presence: 'required',
  pattern: '', ignoreCase: false, must: 'not_match', examples: [], stored: {}
}

/** The form of a rule, or an empty form. */
export function formOf(rule) {
  if (!rule) return EMPTY
  const { title, description, check_type: checker, scope, severity, category, presets = [], config, examples } = rule
  const { matcher, assert, words, match, hebrew_prefixes: prefixes, max, value, markers, ignore_case: ignoreCase, ...same } = config
  const typed = {
    title, description, checker, scope, severity, category, presets: asLines(presets), ...same,
    check: assert ?? matcher, words: words && asLines(words), part: match === 'part', prefixes, ignoreCase,
    number: (max ?? value)?.toString(), markers: markers && asLines(markers), examples: examples.map(newExample), stored: { words, markers }
  }
  return { ...EMPTY, ...Object.fromEntries(Object.entries(typed).filter(([, field]) => field !== undefined)) }
}

const MATCHER_CONFIG = {
  banned_words: (form) => ({ words: listOf(form, 'words'), match: form.part ? 'part' : 'word', hebrew_prefixes: form.prefixes }),
  regex: (form) => ({ pattern: form.pattern, ignore_case: form.ignoreCase, must: form.must }),
  max_length: (form) => ({ max: Number(form.number) })
}
const ASSERT_CONFIG = {
  bullet_style: (form) => ({ marker: form.marker }),
  continuation_marker: (form) => ({ markers: listOf(form, 'markers'), presence: form.presence })
}

function configOf(form) {
  if (form.checker === AI) return { question: form.question }
  if (MATCHER_CONFIG[form.check]) return { matcher: form.check, ...MATCHER_CONFIG[form.check](form) }
  const value = NUMBERS[form.check] ? { value: Number(form.number) } : ASSERT_CONFIG[form.check]?.(form)
  return { matcher: 'structure', assert: form.check, ...value }
}

/** The fields to save. `enabled` is not here: the switch in the list owns it. */
export function ruleOf(form) {
  return {
    title: form.title,
    description: form.description,
    category: form.category === NEW_CATEGORY ? form.newCategory : form.category,
    presets: lines(form.presets),
    scope: countsThread(form) ? 'thread' : form.scope,
    check_type: form.checker,
    severity: form.severity,
    config: configOf(form),
    examples: form.examples.map((example) => ({
      expect: example.expect,
      posts: example.posts.map((post) => post.text),
      ...(hasMarks(form) ? { open_marks: Number(example.marks) } : {})
    }))
  }
}

/**
 * Where an error of checkRule() or of the server belongs: { field, text }. The text drops the name of the field, which the form shows as
 * its label. An entry of a list is named by its number. `field` is null when the message is not about one field.
 */
export function errorOf(message) {
  const found = /^(?:save\[0\]: )?((?:config\.)?[a-z_]+)((?:\[\d+\]|\.[a-z_]+)*) ((?:must|cannot|has) .+)$/s.exec(message)
  if (!found || found[1] === 'rule') return { field: null, text: message.replace(/^save\[0\]: /, '') }
  const [, name, rest, problem] = found
  const entry = name.startsWith('config.') || name === 'presets' ? /^\[(\d+)\]$/.exec(rest) : null
  if (entry) return { field: name, text: `Entry ${Number(entry[1]) + 1} ${problem}.` }
  return { field: name + rest, text: `${problem[0].toUpperCase()}${problem.slice(1)}.` }
}

const NONE = { state: 'none', badge: 'No examples', tone: 'neutral', lines: [] }

/** A test result of a rule in words: its state (right, wrong, unsure, unfinished or none), the badge, and the counts. */
export function testOf({ judge, score, examples }) {
  if (examples.length === 0) return NONE
  const { caught, missed, passed, false_alarms: alarms, unscored } = score
  // Jev gives no answer about an example without the post that the rule is about.
  const unsure = examples.filter(({ result }) => result === 'unsure').length
  const open = unscored - unsure
  const wrong = examples.filter(({ expect, result }) => ['pass', 'fail', 'not_applicable'].includes(result) && (expect === 'fail') !== (result === 'fail')).map((one) => one.example_index + 1)
  const lines = [
    caught + missed > 0 && `Caught ${caught} of ${caught + missed}`,
    passed + alarms > 0 && `Passed ${passed} of ${passed + alarms}`,
    wrong.length > 0 && `Wrong on example ${wrong.join(', ')}`,
    unsure > 0 && `Not sure about ${unsure}`,
    open > 0 && `${open} not tested, ${judge === 'jev' ? 'no such post' : 'out of time'}`
  ].filter(Boolean)
  if (wrong.length > 0) return { state: 'wrong', badge: 'Test failed', tone: 'danger', lines }
  if (unsure > 0) return { state: 'unsure', badge: 'Not sure', tone: 'warning', lines }
  return unscored > 0 ? { state: 'unfinished', badge: 'Not finished', tone: 'warning', lines } : { state: 'right', badge: 'Test passed', tone: 'success', lines }
}

const rulesIn = (count) => (count === 1 ? '1 rule' : `${count} rules`)

/** The outcome of a test of all the rules, for the message above the list. `untested` counts the rules with no result: those for an AI when Jev
 * was not asked, or, with `failed`, those of a request that did not work. */
export function testSummary(tests, untested, failed = false) {
  const count = (state) => tests.filter((test) => test.state === state).length
  const wrong = count('wrong')
  const parts = [
    wrong > 0 && `${rulesIn(wrong)} failed.`,
    count('right') > 0 && `${rulesIn(count('right'))} passed.`,
    count('unsure') > 0 && `${rulesIn(count('unsure'))} without a clear answer.`,
    count('unfinished') > 0 && `${rulesIn(count('unfinished'))} did not finish.`,
    count('none') > 0 && `${rulesIn(count('none'))} without examples.`,
    untested > 0 && `${rulesIn(untested)} ${failed ? 'not tested.' : 'checked by an AI: not tested here.'}`
  ].filter(Boolean)
  return { tone: failed || wrong + count('unsure') + count('unfinished') > 0 ? 'warning' : count('right') > 0 ? 'success' : 'info', text: parts.join(' ') }
}
