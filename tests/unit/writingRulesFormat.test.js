// @vitest-environment node
// #1053 Task 1: the rule format and the default rules (src/utils/writingRules/).
import { describe, expect, it } from 'vitest'
import { ASSERTS, CATEGORIES, MATCHERS, RULE_LIMITS, RuleFormatError, SCOPES, checkRule, presetsOf, rulesFor, inPreset, onlyInDefault, presetChanges, presetNameProblem, presetNamed } from '../../src/utils/writingRules/format.js'
import { scoreExamples } from '../../src/utils/writingRules/engine.js'
import { errorOf, formOf, ruleOf, testOf, testSummary } from '../../src/utils/writingRules/form.js'
import { defaultKeyOf, defaultRules } from '../../src/utils/writingRules/defaults.js'

const words = (over = {}) => ({ title: 'No hype', category: 'vocabulary', check_type: 'deterministic', config: { matcher: 'banned_words', words: ['game changer', 'מהפכני'] }, ...over })
const question = (over = {}) => ({ title: 'Tone', category: 'voice', check_type: 'llm_eval', config: { question: 'Is it calm?' }, ...over })
const withConfig = (config, over = {}) => words({ config, ...over })
const structure = (assert, more = {}, over = {}) => withConfig({ matcher: 'structure', assert, ...more }, over)
const long = (n) => 'x'.repeat(n)

describe('checkRule', () => {
  it('fills in every field that was not sent', () => {
    expect(checkRule(words())).toEqual({
      title: 'No hype', description: '', enabled: true, category: 'vocabulary', presets: [], scope: 'post', check_type: 'deterministic', severity: 'warning',
      config: { matcher: 'banned_words', words: ['game changer', 'מהפכני'], match: 'word', hebrew_prefixes: false }, examples: []
    })
    expect(checkRule(withConfig({ matcher: 'regex', pattern: ' a' })).config).toEqual({ matcher: 'regex', pattern: ' a', ignore_case: false, must: 'not_match' })
    expect(checkRule(question()).config).toEqual({ question: 'Is it calm?' })
  })

  it('takes up to 5 presets, trims them, and keeps one of two names that differ only by case', () => {
    expect(checkRule(words({ presets: [' X thread, Hebrew ', 'x THREAD, hebrew', 'LinkedIn'] })).presets).toEqual(['X thread, Hebrew', 'LinkedIn'])
    expect(checkRule({ title: 'New' }, checkRule(words({ presets: ['A'] }))).presets).toEqual(['A'])
    for (const presets of ['A', [''], [long(41)], [1], ['a', 'b', 'c', 'd', 'e', 'f'], ['a', '*'], ['two\nlines'], null]) expect(() => checkRule(words({ presets })), JSON.stringify(presets)).toThrow(/^presets/)
  })

  it('chooses the rules of one preset and no other, whatever the case; a rule that names none is in the default preset', () => {
    const rules = [{ id: 'old' }, { id: 'none', presets: [] }, { id: 'he', presets: ['X Hebrew'] }, { id: 'both', presets: ['LinkedIn', 'x hebrew'] }, { id: 'main', presets: ['default', 'LinkedIn'] }]
    const ids = (chosen) => chosen.map((rule) => rule.id)
    expect(ids(rulesFor(rules))).toEqual(['old', 'none', 'main'])
    expect(ids(rulesFor(rules, 'DEFAULT'))).toEqual(['old', 'none', 'main'])
    expect(ids(rulesFor(rules, 'x HEBREW'))).toEqual(['he', 'both'])
    expect(ids(rulesFor(rules, 'linkedin'))).toEqual(['both', 'main'])
    expect(rulesFor(rules, 'Blog')).toEqual([])
    // The default preset under a name of its own: "default" is then a preset like any other.
    expect(ids(rulesFor(rules, undefined, 'Everything'))).toEqual(['old', 'none'])
    expect(ids(rulesFor(rules, 'Default', 'Everything'))).toEqual(['main'])
    expect(inPreset(rules[1], 'everything', 'Everything')).toBe(true)
    expect(rules.map((rule) => onlyInDefault(rule))).toEqual([true, true, false, false, false])
  })

  it('lists the presets, the default one first, then the stored ones, then a name that only a rule has, each with its rules', () => {
    const rules = [{ id: 'none', presets: [] }, { id: 'he', presets: ['X Hebrew'] }, { id: 'both', presets: ['LinkedIn', 'x hebrew'] }]
    expect(presetsOf(rules)).toEqual([{ name: 'Default', default: true, rules: 1 }, { name: 'X Hebrew', rules: 2 }, { name: 'LinkedIn', rules: 1 }])
    expect(presetsOf(rules, [{ id: 'p1', name: 'Empty' }, { default: true, name: 'Everything' }, { id: 'p2', name: 'linkedin' }])).toEqual([
      { name: 'Everything', default: true, rules: 1 }, { id: 'p1', name: 'Empty', rules: 0 }, { id: 'p2', name: 'linkedin', rules: 1 }, { name: 'X Hebrew', rules: 2 }
    ])
    expect(presetNamed(presetsOf(rules), 'x hebrew')).toMatchObject({ name: 'X Hebrew' })
    expect(presetNamed(presetsOf(rules), 'Blog')).toBeUndefined()
  })

  it('accepts every matcher, assert, scope and category, and a category of the user', () => {
    const configs = [
      { matcher: 'banned_words', words: ['a'], match: 'part', hebrew_prefixes: true },
      { matcher: 'regex', pattern: '^#', ignore_case: true, must: 'match' },
      { matcher: 'max_length', max: 280 },
      ...['no_empty_posts', 'no_bare_domains', 'no_image_with_quote', 'no_open_marks'].map((assert) => ({ matcher: 'structure', assert })),
      { matcher: 'structure', assert: 'bullet_style', marker: '•' },
      { matcher: 'structure', assert: 'continuation_marker', markers: ['👇', '🧵'], presence: 'required' },
      ...['min_posts', 'max_posts', 'max_lines'].map((assert) => ({ matcher: 'structure', assert, value: 5 }))
    ]
    for (const config of configs) expect(checkRule(withConfig(config)).config).toEqual(config)
    expect(new Set(configs.map((one) => one.matcher))).toEqual(new Set(MATCHERS))
    expect(new Set(configs.flatMap((one) => one.assert ?? []))).toEqual(new Set(ASSERTS))
    for (const scope of SCOPES) expect(checkRule(words({ scope })).scope).toBe(scope)
    for (const category of [...CATEGORIES, 'My own']) expect(checkRule(words({ category })).category).toBe(category)
  })

  it('gives a rule that counts posts the scope thread, and refuses another scope', () => {
    expect(checkRule(structure('max_posts', { value: 5 })).scope).toBe('thread')
    expect(() => checkRule(structure('min_posts', { value: 5 }, { scope: 'post' }))).toThrow('scope must be thread for min_posts')
  })

  it.each([
    ['not an object', [], 'rule', 'must be an object'],
    ['an unknown field', words({ colour: 'red' }), 'rule', 'unknown field: colour'],
    ['no title', words({ title: '  ' }), 'title', '1 to 120'],
    ['a long title', words({ title: long(121) }), 'title', '1 to 120'],
    ['a long description', words({ description: long(1001) }), 'description', 'at most 1000'],
    ['enabled as text', words({ enabled: 'yes' }), 'enabled', 'true or false'],
    ['a long category', words({ category: long(41) }), 'category', '1 to 40'],
    ['an unknown scope', words({ scope: 'third_post' }), 'scope', 'must be one of post, thread'],
    ['an unknown check type', words({ check_type: 'magic' }), 'check_type', 'must be one of'],
    ['an unknown severity', words({ severity: 'fatal' }), 'severity', 'must be one of error, warning'],
    ['no config', words({ config: undefined }), 'config', 'must be an object'],
    ['an unknown matcher', withConfig({ matcher: 'magic' }), 'config.matcher', 'must be one of'],
    ['a name every object has as matcher', withConfig({ matcher: 'constructor' }), 'config.matcher', 'must be one of'],
    ['no words', withConfig({ matcher: 'banned_words', words: [] }), 'config.words', '1 to 200 items'],
    ['too many words', withConfig({ matcher: 'banned_words', words: Array.from({ length: 201 }, (_, i) => `w${i}`) }), 'config.words', '1 to 200 items'],
    ['a long word', withConfig({ matcher: 'banned_words', words: ['ok', long(101)] }), 'config.words[1]', '1 to 100'],
    ['a blank word', withConfig({ matcher: 'banned_words', words: [' '] }), 'config.words[0]', '1 to 100'],
    ['a wrong match', withConfig({ matcher: 'banned_words', words: ['a'], match: 'all' }), 'config.match', 'word, part'],
    ['a field of another matcher', withConfig({ matcher: 'banned_words', words: ['a'], max: 3 }), 'config', 'unknown field: max'],
    ['an empty pattern', withConfig({ matcher: 'regex', pattern: '' }), 'config.pattern', 'must not be empty'],
    ['a long pattern', withConfig({ matcher: 'regex', pattern: long(501) }), 'config.pattern', 'at most 500'],
    ['a max of 0', withConfig({ matcher: 'max_length', max: 0 }), 'config.max', 'whole number from 1'],
    ['a max with a fraction', withConfig({ matcher: 'max_length', max: 1.5 }), 'config.max', 'whole number from 1'],
    ['an unknown assert', structure('no_fun'), 'config.assert', 'must be one of'],
    ['an assert with no value', structure('max_lines'), 'config.value', 'whole number'],
    ['a value the assert does not take', structure('no_empty_posts', { value: 1 }), 'config', 'unknown field: value'],
    ['markers with no presence', structure('continuation_marker', { markers: ['👇'] }), 'config.presence', 'required, forbidden'],
    ['a blank bullet marker', structure('bullet_style', { marker: '' }), 'config.marker', '1 to 20'],
    ['no question', question({ config: { question: '' } }), 'config.question', '1 to 2000'],
    ['a long question', question({ config: { question: long(2001) } }), 'config.question', '1 to 2000'],
    ['a matcher in a question', question({ config: { question: 'a', matcher: 'regex' } }), 'config', 'unknown field: matcher'],
    ['too many examples', words({ examples: Array(21).fill({ expect: 'pass', posts: ['a'] }) }), 'examples', '0 to 20 items'],
    ['an example with no expectation', words({ examples: [{ posts: ['a'] }] }), 'examples[0].expect', 'pass, fail'],
    ['an example with no post', words({ examples: [{ expect: 'pass', posts: [] }] }), 'examples[0].posts', '1 to 25 items'],
    ['an example with too many posts', words({ examples: [{ expect: 'pass', posts: Array(26).fill('a') }] }), 'examples[0].posts', '1 to 25 items'],
    ['a long example post', words({ examples: [{ expect: 'pass', posts: ['a', long(2001)] }] }), 'examples[0].posts[1]', 'at most 2000'],
    ['open marks in another rule', words({ examples: [{ expect: 'pass', posts: ['a'], open_marks: 1 }] }), 'examples[0]', 'unknown field: open_marks'],
    ['a fail example that text cannot show', structure('no_image_with_quote', {}, { examples: [{ expect: 'fail', posts: ['a'] }] }), 'examples[0].expect', 'must be pass']
  ])('refuses %s and names the field', (_name, input, field, problem) => {
    let error
    try {
      checkRule(input)
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(RuleFormatError)
    expect(error.field).toBe(field)
    expect(error.message).toContain(problem)
  })

  it('refuses a rule over 32 KB, counted in bytes', () => {
    const example = { expect: 'pass', posts: ['ש'.repeat(2000)] } // 2 bytes a letter
    expect(() => checkRule(words({ examples: Array(7).fill(example) }))).not.toThrow()
    expect(() => checkRule(words({ examples: Array(9).fill(example) }))).toThrow('at most 32 KB')
    expect(RULE_LIMITS.bytes).toBe(32768)
  })

  it('changes only the fields sent, and checks the whole rule again', () => {
    const current = { id: 'r1', version: 3, ...checkRule(words({ severity: 'error', examples: [{ expect: 'pass', posts: ['calm'] }] })) }
    const next = checkRule({ title: 'Calm words' }, current)
    expect(next).toEqual({ ...checkRule(words({ severity: 'error', examples: current.examples })), title: 'Calm words' })
    for (const field of ['enabled', 'severity', 'scope', 'description', 'examples']) expect(() => checkRule({ [field]: null }, current), field).toThrow(RuleFormatError)
    for (const field of ['match', 'hebrew_prefixes']) expect(() => checkRule({ config: { ...current.config, [field]: null } }, current), field).toThrow(RuleFormatError)
    expect(() => checkRule({ check_type: 'llm_eval' }, current)).toThrow('config has an unknown field')
    expect(checkRule({ check_type: 'llm_eval', config: { question: 'Calm?' } }, current).config).toEqual({ question: 'Calm?' })
  })
})

describe('the default rules', () => {
  it('are the seven of the plan, each a valid rule with a pass and a fail example', () => {
    const rules = defaultRules()
    expect(rules.map((rule) => rule.id)).toEqual(['language_formatting', 'voice', 'thread_structure', 'clarity', 'source_fidelity', 'media_consistency', 'open_marks'].map((key) => `default:${key}`))
    for (const { id, default_key, version, ...content } of rules) {
      expect(id).toBe(`default:${default_key}`)
      expect(version).toBeGreaterThanOrEqual(1)
      expect(checkRule(content)).toEqual(content)
      expect(new Set(content.examples.map((one) => one.expect)), id).toEqual(new Set(['pass', 'fail']))
      expect(content.severity).toBe('warning')
    }
    expect(rules.filter((rule) => rule.check_type === 'deterministic').map((rule) => rule.default_key)).toEqual(['open_marks'])
    expect(rules.find((rule) => rule.default_key === 'source_fidelity').config.question).toContain('not_applicable')
  })

  it('are new objects on each call, and only a real key is a default id', () => {
    defaultRules()[0].config.question = 'changed'
    expect(defaultRules()[0].config.question).not.toBe('changed')
    expect(defaultKeyOf('default:voice')).toBe('voice')
    for (const id of ['default:nothing', 'voice', 'default:', null, 7]) expect(defaultKeyOf(id)).toBeNull()
  })
})

describe('the rule form (#1053 Task 6)', () => {
  it('gives back every default and every check as it was', () => {
    const configs = [
      { matcher: 'banned_words', words: ['a', 'מהפכני'], match: 'part', hebrew_prefixes: true },
      { matcher: 'regex', pattern: ' ^#', ignore_case: true, must: 'match' },
      { matcher: 'max_length', max: 280 },
      { matcher: 'structure', assert: 'no_bare_domains' },
      { matcher: 'structure', assert: 'bullet_style', marker: '•' },
      { matcher: 'structure', assert: 'continuation_marker', markers: ['👇', '(1  of)', 'more\u00a0👇'], presence: 'forbidden' },
      { matcher: 'structure', assert: 'min_posts', value: 3 }
    ]
    const rules = configs.map((config) => checkRule(withConfig(config, { category: 'My own', severity: 'error', examples: [{ expect: 'fail', posts: ['a\n---\nb', ''] }] })))
    for (const rule of [...rules, ...defaultRules()]) {
      expect(checkRule({ ...ruleOf(formOf(rule)), enabled: true })).toEqual(Object.fromEntries(Object.entries(rule).filter(([key]) => !['id', 'default_key', 'version'].includes(key))))
    }
  })

  it('keeps the inner spaces of an entry when another one is added', () => {
    const rule = checkRule(withConfig({ matcher: 'structure', assert: 'continuation_marker', markers: ['(1  of)'], presence: 'required' }))
    const form = formOf(rule)
    expect(ruleOf({ ...form, markers: `${form.markers}\n\n👇 ` }).config.markers).toEqual(['(1  of)', '👇'])
  })

  it('puts an error at its field, and names the entry of a list', () => {
    expect(errorOf('save[0]: config.words[2] must be text of 1 to 100 characters')).toEqual({ field: 'config.words', text: 'Entry 3 must be text of 1 to 100 characters.' })
    expect(errorOf('examples[1].posts[0] must be text of at most 2000 characters')).toEqual({ field: 'examples[1].posts[0]', text: 'Must be text of at most 2000 characters.' })
    expect(errorOf('save[0]: config.pattern cannot be used: missing )')).toEqual({ field: 'config.pattern', text: 'Cannot be used: missing ).' })
    for (const whole of ['rule must be at most 32 KB', 'Writing rules are not turned on for this account.']) expect(errorOf(whole)).toEqual({ field: null, text: whole })
  })
})

describe('a rule test in words', () => {
  const test = (...pairs) => {
    const rule = { examples: pairs.map(([expect]) => ({ expect })) }
    const results = pairs.map(([, result]) => result)
    return testOf({ score: scoreExamples(rule, results), examples: pairs.map(([expect, result], i) => ({ example_index: i, expect, result })) })
  }

  it('says what was right, what was wrong and what ran out of time', () => {
    expect(test(['fail', 'fail'], ['pass', 'pass'])).toMatchObject({ state: 'right', lines: ['Caught 1 of 1', 'Passed 1 of 1'] })
    expect(test(['fail', 'pass'], ['fail', 'fail'], ['pass', 'fail'], ['pass', null])).toMatchObject({
      state: 'wrong', lines: ['Caught 1 of 2', 'Passed 0 of 1', 'Wrong on example 1, 3', '1 not tested, out of time']
    })
    expect(test(['pass', null])).toMatchObject({ state: 'unfinished', lines: ['1 not tested, out of time'] })
    expect(test()).toMatchObject({ state: 'none', lines: [] })
    const jev = (expect, result) => testOf({ judge: 'jev', score: scoreExamples({ examples: [{ expect }] }, [result]), examples: [{ example_index: 0, expect, result }] })
    expect(jev('fail', 'unsure')).toEqual({ state: 'unsure', badge: 'Not sure', tone: 'warning', lines: ['Not sure about 1'] })
    expect(jev('pass', null)).toMatchObject({ state: 'unfinished', lines: ['1 not tested, no such post'] })
    expect(testSummary([jev('pass', 'unsure')], 0)).toEqual({ tone: 'warning', text: '1 rule without a clear answer.' })
  })

  it('sums up all the rules, and never calls a rule without a result passed', () => {
    const right = test(['fail', 'fail'])
    expect(testSummary([right, right], 1)).toEqual({ tone: 'success', text: '2 rules passed. 1 rule checked by an AI: not tested here.' })
    expect(testSummary([right, test(['fail', 'pass']), test(['pass', null]), test()], 0)).toEqual({ tone: 'warning', text: '1 rule failed. 1 rule passed. 1 rule did not finish. 1 rule without examples.' })
    expect(testSummary([right, right], 1, true)).toEqual({ tone: 'warning', text: '2 rules passed. 1 rule not tested.' })
    expect(testSummary([], 7)).toEqual({ tone: 'info', text: '7 rules checked by an AI: not tested here.' })
  })
})

describe('a preset changed for several rules at once', () => {
  const rules = [
    { id: 'a', version: 1, presets: [] },
    { id: 'b', version: 2, presets: ['Blog', 'LinkedIn'] },
    { id: 'c', version: 3, presets: ['blog'] },
    { id: 'd', version: 4 }
  ]

  it('puts the chosen rules in the preset, takes the others out, and leaves out a rule that has it right', () => {
    expect(presetChanges(rules, { name: 'Blog', ids: ['a', 'b'] })).toEqual([{ id: 'a', version: 1, presets: ['Blog'] }, { id: 'c', version: 3, presets: [] }])
    expect(presetChanges(rules, { name: 'New', ids: [] })).toEqual([])
    expect(presetChanges(rules, { name: 'New', ids: ['b', 'd'] })).toEqual([{ id: 'b', version: 2, presets: ['Blog', 'LinkedIn', 'New'] }, { id: 'd', version: 4, presets: ['New'] }])
  })

  it('the default preset: a rule of another preset joins by its name, one in both can leave, and one in no other stays', () => {
    const both = { id: 'e', version: 5, presets: ['Everything', 'Blog'] }
    const named = { id: 'f', version: 6, presets: ['everything'] }
    expect(presetChanges([...rules, both, named], { name: 'Everything', main: 'Everything', ids: ['c'] })).toEqual([{ id: 'c', version: 3, presets: ['blog', 'Everything'] }, { id: 'e', version: 5, presets: ['Blog'] }])
    expect(presetChanges([...rules, both, named], { name: 'Everything', main: 'Everything', ids: ['a', 'd', 'e', 'f'] })).toEqual([])
  })

  it('refuses a name that is empty, too long, a star, or another preset', () => {
    expect(presetNameProblem('', [])).toMatch(/name/)
    expect(presetNameProblem('x'.repeat(RULE_LIMITS.preset + 1), [])).toMatch(/at most 40/)
    expect(presetNameProblem('*', [])).toMatch(/not allowed/)
    expect(presetNameProblem('blog', ['Blog'])).toMatch(/exists/)
    expect(presetNameProblem('Blog', ['LinkedIn'])).toBeNull()
  })
})
