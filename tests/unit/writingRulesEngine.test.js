// @vitest-environment node
// #1053 Task 2: the rule engine (src/utils/writingRules/engine.js and pattern.js).
import { describe, expect, it } from 'vitest'
import { checkRule } from '../../src/utils/writingRules/format.js'
import { defaultRules } from '../../src/utils/writingRules/defaults.js'
import { runExamples, runRules, scoreExamples } from '../../src/utils/writingRules/engine.js'
import { PatternError, compilePattern } from '../../src/utils/writingRules/pattern.js'

const rule = (config, over = {}) => ({ id: 'r1', ...checkRule({ title: 'Rule', category: 'formatting', check_type: 'deterministic', config, ...over }) })
const words = (list, more = {}, over) => rule({ matcher: 'banned_words', words: list, ...more }, over)
const pattern = (source, more = {}, over) => rule({ matcher: 'regex', pattern: source, ...more }, over)
const structure = (assert, more = {}, over) => rule({ matcher: 'structure', assert, ...more }, over)
const question = (over = {}) => ({ id: 'q1', ...checkRule({ title: 'Tone', category: 'voice', check_type: 'llm_eval', config: { question: 'Is it calm?' }, ...over }) })
const draft = (...posts) => ({ posts: posts.map((post, i) => ({ id: `p${i + 1}`, ...(typeof post === 'string' ? { text: post } : post) })) })

/** The findings of one rule, short: [post_index, match]. Every match is checked against the text it came from. */
function hits(one, ...posts) {
  const target = draft(...posts)
  const result = runRules([one], target)
  expect(result.unfinished).toEqual([])
  for (const finding of result.findings) {
    if (finding.start !== null) expect(target.posts[finding.post_index - 1].text.slice(finding.start, finding.end)).toBe(finding.match)
  }
  return result.findings.map((finding) => [finding.post_index, finding.match])
}

describe('banned_words', () => {
  it('finds whole words, ignoring case, after an emoji and in Hebrew', () => {
    expect(hits(words(['game changer', 'מהפכני']), '👩‍👩‍👧 A Game Changer, really', 'זה כלי מהפכני!', 'calm')).toEqual([[1, 'Game Changer'], [2, 'מהפכני']])
    expect(hits(words(['cat']), 'concatenate, cats, cat2, cat, (cat) 𝒳cat cat𝒳 🐈cat')).toEqual([[1, 'cat'], [1, 'cat'], [1, 'cat']])
    expect(hits(words(['שלום']), 'שלומות שָׁלוֹם שלוםָ')).toEqual([])
  })

  it.each([
    ['—', 'This is not a tool—it is a revolution'],
    ['—', 'זה לא כלי—זו מהפכה'],
    ['...', 'wait for it...'],
    ['!!', 'וואו!!'],
    ['🚀', 'Launching today🚀'],
    ['🚀', '❤️🚀'],
    ['❤', 'I ❤️ this'],
    ['revolution', '⚠️revolution'],
    ['מהפכה', '✔️מהפכה'],
    ['revolution', '✔\uFE0Erevolution'],
    ['1️⃣', 'step 1️⃣']
  ])('finds %s in "%s": a symbol may touch a letter, and a letter may touch a symbol', (word, text) => {
    expect(hits(words([word]), text)).toEqual([[1, word]])
  })

  it('finds a phrase across a line break or a no-break space, and an accent in either Unicode form', () => {
    expect(hits(words(['game changer', 'café']), 'game\u00a0changer, game\nchanger, cafe\u0301')).toHaveLength(3)
    expect(hits(words(['cafe']), 'cafe\u0301')).toEqual([])
  })

  it('finds a part of a word only with match part, and treats every character of a word as itself', () => {
    expect(hits(words(['cat'], { match: 'part' }), 'concatenate')).toEqual([[1, 'cat']])
    expect(hits(words(['a.b*(c)', 'x-y', '$1/2^', '\\d']), 'a.b*(c) aab x-y $1/2^ \\d 5')).toEqual([[1, 'a.b*(c)'], [1, 'x-y'], [1, '$1/2^'], [1, '\\d']])
  })

  it('finds a word after one to three Hebrew prefixes only when asked, and not after four or after another letter', () => {
    const text = 'מהפכה והמהפכה שבמהפכה וכשהמהפכה גמהפכה'
    expect(hits(words(['מהפכה']), text)).toEqual([[1, 'מהפכה']])
    expect(hits(words(['מהפכה'], { hebrew_prefixes: true }), text)).toHaveLength(3)
    expect(hits(words(['AI'], { hebrew_prefixes: true }), 'הAI ובAI fAI')).toEqual([[1, 'AI'], [1, 'AI']])
  })

  it('reports the longest of two words that overlap, once', () => {
    expect(hits(words(['game', 'game changer']), 'a game changer, a game')).toEqual([[1, 'game changer'], [1, 'game']])
  })
})

describe('regex', () => {
  it('finds each match with UTF-16 offsets, after an emoji and in Hebrew', () => {
    expect(hits(pattern('!+'), '🎉 wow!! no!', 'calm')).toEqual([[1, '!!'], [1, '!']])
    expect(hits(pattern('[א-ת]+ה\\b|שלום'), '👍🏽 אמר שלום')).toEqual([[1, 'שלום']])
    expect(hits(pattern('WOW', { ignore_case: true }), 'wow')).toEqual([[1, 'wow']])
    expect(hits(pattern('WOW'), 'wow')).toEqual([])
    expect(hits(pattern('(?m)^#'), '#a\n#b')).toEqual([[1, '#'], [1, '#']])
  })

  it('finds a post that does not match when it must, and for the thread asks one post to match', () => {
    expect(hits(pattern('\\?', { must: 'match' }), 'why?', 'because')).toEqual([[2, null]])
    expect(hits(pattern('\\?', { must: 'match' }, { scope: 'thread' }), 'why?', 'because')).toEqual([])
    expect(hits(pattern('\\?', { must: 'match' }, { scope: 'thread' }), 'so', 'because')).toEqual([[null, null]])
  })

  it('gives one finding for a pattern that matches nothing at every place', () => {
    expect(hits(pattern('x*'), 'abc')).toEqual([[1, '']])
    expect(hits(pattern('^$'), '', 'a')).toEqual([[1, '']])
  })

  it('refuses a pattern the engine does not know, and one that would be slow because it is large', () => {
    for (const bad of ['(', '(?=a)', '(?<=a)b', '(a)\\1', 'a{1001}', '((a{0,100}){0,100}){0,100}']) expect(() => compilePattern(bad), bad).toThrow(PatternError)
    expect(() => compilePattern('a{0,1000}'.repeat(55))).toThrow('the pattern is too large')
    for (const fine of ['^.{0,280}$', '(a+)+$', '\\p{Hebrew}+', '\\b(one|two)\\b']) expect(() => compilePattern(fine), fine).not.toThrow()
  })
})

describe('max_length and structure', () => {
  it.each([
    ['max_length counts as X does', rule({ matcher: 'max_length', max: 25 }), ['https://example.com/a/very/long/address 1', 'x'.repeat(25)], ['https://example.com/a/very/long/address 12', 'ש'.repeat(26)], 2],
    ['no_empty_posts', structure('no_empty_posts'), ['a', { text: '', images: ['u'] }, { text: '', embeddedTweet: 'https://x.com/a/status/1' }], ['', ' \n', { text: '', images: [] }], 3],
    ['no_image_with_quote', structure('no_image_with_quote'), [{ text: 'a', images: ['u'] }, { text: 'a', embeddedTweet: 'u' }], [{ text: 'a', images: ['u'], embeddedTweet: 'u' }], 1],
    ['max_lines', structure('max_lines', { value: 2 }), ['a\nb'], ['a\n\nb'], 1],
    ['min_posts', structure('min_posts', { value: 2 }), ['a', 'b'], ['a'], 1],
    ['max_posts', structure('max_posts', { value: 2 }), ['a', 'b'], ['a', 'b', 'c'], 1]
  ])('%s', (_name, one, good, bad, count) => {
    expect(hits(one, ...good)).toEqual([])
    const found = hits(one, ...bad)
    expect(found).toHaveLength(count)
    expect(found.every(([, match]) => match === null)).toBe(true)
  })

  it('no_bare_domains leaves out addresses, emails, file names and sentences', () => {
    const one = structure('no_bare_domains')
    expect(hits(one, 'https://example.com www.example.com me@example.com Node.js v1.2 etc. end.So ... a..com trust.me https://github.com/me/foo.io')).toEqual([])
    expect(hits(one, '🎉 see example.com.', 'באתר shop.example.co.il/page', '(Example.COM) https://a.com b.io', 'github.com/me/foo.io')).toEqual([[1, 'example.com'], [2, 'shop.example.co.il'], [3, 'Example.COM'], [3, 'b.io'], [4, 'github.com']])
  })

  it('bullet_style finds every other bullet at the start of a line', () => {
    const one = structure('bullet_style', { marker: '•' })
    expect(hits(one, '• a\n • ב\nx - y\n-5 degrees\n— Steve')).toEqual([])
    expect(hits(one, 'list:\n- a\n  * ב\n👉 c\n• d')).toEqual([[1, '-'], [1, '*'], [1, '👉']])
    expect(hits(structure('bullet_style', { marker: '✔️' }), '✔️ a\n✔ b')).toEqual([])
  })

  it('continuation_marker: required in every post but the last of the thread, or forbidden everywhere', () => {
    const needed = structure('continuation_marker', { markers: ['👇', '>>'], presence: 'required' })
    expect(hits(needed, 'a 👇', 'b >>', 'c')).toEqual([])
    expect(hits(needed, 'a 👇', 'b', 'c')).toEqual([[2, null]])
    expect(hits(needed, 'alone')).toEqual([])
    expect(hits(structure('continuation_marker', { markers: ['👇'], presence: 'forbidden' }), 'א 👇👇', 'b')).toEqual([[1, '👇'], [1, '👇']])
    expect(hits(structure('continuation_marker', { markers: ['>', '>>'], presence: 'forbidden' }), 'a >>>')).toEqual([[1, '>>'], [1, '>']])
  })

  it('no_open_marks shows where each mark is, and says nothing when marks are not available', () => {
    const one = structure('no_open_marks', {}, { scope: 'post' })
    const target = draft('hello world', 'new text')
    const marks = [{ post_id: 'p1', status: 'ok', start: 6, end: 11 }, { post_id: 'p2', status: 'stale', start: 0, end: 3 }, { post_id: 'gone', status: 'gone', start: 0, end: 3 }]
    const found = (openMarks, scope = 'post') => runRules([{ ...one, scope }], target, { openMarks }).findings.map((finding) => [finding.post_index, finding.match])
    expect(found(marks)).toEqual([[1, 'world'], [2, null], [null, null]])
    expect(found(marks, 'first_post')).toEqual([[1, 'world']])
    expect(found([])).toEqual([])
    expect(found(null)).toEqual([])
  })
})

describe('scopes', () => {
  it.each([
    ['post', [1], [1, 2], [1, 2, 3]],
    ['thread', [1], [1, 2], [1, 2, 3]],
    ['first_post', [1], [1], [1]],
    ['second_post', [], [2], [2]],
    ['last_post', [1], [2], [3]]
  ])('%s on one, two and three posts', (scope, ...expected) => {
    for (const [i, indexes] of expected.entries()) {
      const target = Array(i + 1).fill('bad')
      expect(hits(words(['bad'], {}, { scope }), ...target).map(([index]) => index)).toEqual(indexes)
      const { questions } = runRules([question({ scope })], draft(...target))
      const ids = indexes.map((index) => `p${index}`)
      expect(questions.map((one) => one.post_ids)).toEqual(ids.length === 0 ? [] : [scope === 'thread' ? null : ids])
    }
  })
})

describe('runRules', () => {
  it('gives findings in post order with the plan fields, counts by severity, and skips a rule that is off', () => {
    const result = runRules(
      [structure('max_posts', { value: 1 }), { ...words(['bad'], {}, { severity: 'error' }), id: 'r2' }, { ...words(['so'], {}, { enabled: false }), id: 'r3' }, question(), question({ enabled: false })],
      draft('so good', 'so bad')
    )
    expect(result).toEqual({
      findings: [
        { rule_id: 'r2', title: 'Rule', severity: 'error', post_id: 'p2', post_index: 2, start: 3, end: 6, match: 'bad', message: 'This word or phrase is on the banned list.' },
        { rule_id: 'r1', title: 'Rule', severity: 'warning', post_id: null, post_index: null, start: null, end: null, match: null, message: 'The thread has 2 posts. The limit is 1.' }
      ],
      questions: [{ rule_id: 'q1', title: 'Tone', severity: 'warning', scope: 'post', question: 'Is it calm?', post_ids: ['p1', 'p2'] }],
      counts: { errors: 1, warnings: 1 }, truncated: false, unfinished: []
    })
    expect(runRules([], { posts: null })).toMatchObject({ findings: [], questions: [] })
  })

  it('stops at 200 findings: exactly 200 is complete, one more is cut and later rules are unfinished', () => {
    expect(runRules([words(['a'])], draft('a '.repeat(200)))).toMatchObject({ truncated: false, unfinished: [], counts: { warnings: 200 } })
    const cut = runRules([words(['a']), { ...words(['b']), id: 'r2' }], draft('a '.repeat(201)))
    expect(cut).toMatchObject({ truncated: true, unfinished: ['r1', 'r2'], counts: { warnings: 200 } })
  })

  it('runs patterns last, and lists every rule that had no time left as unfinished', () => {
    let time = 0
    const now = () => (time += 10)
    const result = runRules([{ ...pattern('b'), id: 'slow' }, { ...words(['bad']), id: 'fast' }], draft('bad', 'b', 'b', 'b', 'b'), { now, deadline: 100 })
    expect(result.unfinished).toEqual(['slow'])
    expect(result.findings.filter((one) => one.rule_id === 'fast')).toHaveLength(1)
  })

  it('treats a stored pattern that no longer compiles as unfinished, not as passed', () => {
    expect(runRules([{ ...pattern('a'), config: { matcher: 'regex', pattern: '(', ignore_case: false, must: 'not_match' } }], draft('a')).unfinished).toEqual(['r1'])
  })

  // The longest post is 4,000 characters. A pattern ends near its budget, or is listed as unfinished; the slack is one search on a slow runner.
  it.each([
    ['a.*b|a', 'a.*b|a'],
    ['a nested one', '(?:a.*){40}b|a'],
    ['500 characters', `(?:${'a.*'.repeat(164)})b|a`],
    ['the largest program that is allowed', '(?:\\pL*\\pL){330}!|a']
  ])('a hostile pattern ends in time and never passes: %s', (_name, source) => {
    const started = performance.now()
    const { findings, unfinished } = runRules([pattern(source, { ignore_case: true })], draft('a'.repeat(4000)), { deadline: started + 300 })
    expect(performance.now() - started).toBeLessThan(2000)
    expect(findings.length > 0 || unfinished.length > 0).toBe(true)
  })
})

describe('rule tests', () => {
  const examples = [{ expect: 'fail', posts: ['a game changer'] }, { expect: 'fail', posts: ['a revolution'] }, { expect: 'pass', posts: ['calm'] }, { expect: 'pass', posts: ['the game changer of 1990 was a person'] }]

  it('counts what a rule caught, missed, passed and flagged by mistake, also when the rule is off', () => {
    const one = words(['game changer'], {}, { examples, enabled: false })
    const results = runExamples(one)
    expect(results).toEqual(['fail', 'pass', 'pass', 'fail'])
    expect(scoreExamples(one, results)).toEqual({ caught: 1, missed: 1, passed: 1, false_alarms: 1, unscored: 0 })
  })

  it('scores the answers of a judge: not_applicable catches nothing, and no answer is unscored', () => {
    const one = question({ examples })
    expect(scoreExamples(one, ['fail', 'not_applicable', 'not_applicable', undefined])).toEqual({ caught: 1, missed: 1, passed: 1, false_alarms: 0, unscored: 1 })
  })

  it('gives no answer for an example that ran out of time', () => {
    const one = pattern('b', {}, { examples: [{ expect: 'pass', posts: ['a'] }] })
    expect(runExamples(one, { deadline: -1 })).toEqual([null])
    expect(scoreExamples(one, [null]).unscored).toBe(1)
  })

  it('shares one deadline between the examples: 15 hostile ones do not take 15 budgets', () => {
    const one = pattern('(?:\\pL*\\pL){330}!|a', { ignore_case: true }, { examples: Array(15).fill({ expect: 'pass', posts: ['b'.repeat(2000)] }) })
    const started = performance.now()
    const results = runExamples(one, { deadline: started + 300 })
    expect(performance.now() - started).toBeLessThan(2000)
    expect(results.at(-1)).toBeNull()
  })

  it('passes the examples of every mechanical default', () => {
    for (const one of defaultRules().filter((candidate) => candidate.check_type === 'deterministic')) {
      expect(scoreExamples(one, runExamples(one)), one.id).toMatchObject({ missed: 0, false_alarms: 0, unscored: 0 })
    }
  })
})
