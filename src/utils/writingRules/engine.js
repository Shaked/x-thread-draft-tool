// Runs writing rules on a draft (#1053). Pure: no database, no network, the same code on the server and in the browser (which loads this
// file only when it is needed, because of re2js). A mechanical rule gives findings; a question rule is passed on for a judge to answer.
import { urlSpans, xLength } from '../xLength.js'
import { PatternError, compilePattern } from './pattern.js'

const MAX_FINDINGS = 200
// For all the rules of one check, or all the examples of one rule. It is looked at between searches: a single search cannot be stopped,
// but its time is bounded (pattern.js).
const BUDGET_MS = 1000
const clock = () => performance.now()

/** Thrown inside a check to leave it: the time is up, or there are MAX_FINDINGS findings. */
class Stop extends Error {}

const textOf = (post) => (typeof post?.text === 'string' ? post.text : '')
const hasImages = (post) => Array.isArray(post?.images) && post.images.length > 0
const hasQuote = (post) => typeof post?.embeddedTweet === 'string' && post.embeddedTweet.trim() !== ''

/** The posts a scope covers, as { post, index } with index from 0. A post the draft does not have gives none. */
function inScope(posts, scope) {
  const all = posts.map((post, index) => ({ post, index }))
  if (scope === 'first_post') return all.slice(0, 1)
  if (scope === 'second_post') return all.slice(1, 2)
  if (scope === 'last_post') return all.slice(-1)
  return all
}

// ---- Matchers ----------------------------------------------------------------------------------------------------
// Each one gets a run: { config, scope, posts (the ones in scope), total (posts in the draft), marks, tick, found }.
// tick() stops the check when the time is up. found(message, at, start, end) records a finding: `at` is an entry of posts, or null for the thread.

// A letter, digit or combining mark. The two emoji selectors (U+FE0E, U+FE0F) and the keycap (U+20E3) are
// marks too, but belong to a symbol.
const LETTER = /[\p{L}\p{N}]|(?![\uFE0E\uFE0F\u20E3])\p{M}/u
const HEBREW_PREFIXES = new Set('והבכלמש')
const escaped = (word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/\s+/g, '\\s+')

/** The whole character that ends right before `at`, or ''. */
const charBefore = (text, at) => [...text.slice(Math.max(0, at - 2), at)].at(-1) ?? ''
const charAt = (text, at) => (at < text.length ? String.fromCodePoint(text.codePointAt(at)) : '')

/**
 * True when [start, end) is not a part of a longer word. A side that is itself no letter (a dash, an emoji) can touch anything: "tool—it".
 * With `prefixes`, up to three Hebrew prefix letters may stand before the word.
 */
function isWord(text, start, end, prefixes) {
  if (LETTER.test(charBefore(text, end)) && LETTER.test(charAt(text, end))) return false
  if (!LETTER.test(charAt(text, start))) return true
  for (let at = start; ; at -= 1) {
    if (!LETTER.test(charBefore(text, at))) return true
    if (!prefixes || start - at === 3 || !HEBREW_PREFIXES.has(text[at - 1])) return false
  }
}

/**
 * Where `word` is in the text, ignoring case, with any white space between its parts and accents in either Unicode form.
 * The pattern is the word's own characters, so JavaScript's RegExp is safe here.
 */
function wordSpans(text, word, { match, hebrew_prefixes: prefixes }) {
  const spans = []
  const re = new RegExp([...new Set([word, word.normalize('NFC'), word.normalize('NFD')])].map(escaped).join('|'), 'giu')
  for (let hit = re.exec(text); hit; hit = re.exec(text)) {
    const [start, end] = [hit.index, hit.index + hit[0].length]
    if (match === 'part' || isWord(text, start, end, prefixes)) spans.push([start, end])
    else re.lastIndex = start + charAt(text, start).length
  }
  return spans
}

/** The spans in text order, without those that overlap one before them. Of two that start together the longer stays: "game changer", not "game". */
function withoutOverlaps(spans) {
  let last = 0
  return spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]).filter(([start, end]) => {
    if (start < last) return false
    last = end
    return true
  })
}

function bannedWords({ config, posts, tick, found }) {
  for (const at of posts) {
    const text = textOf(at.post)
    const spans = []
    for (const word of config.words) {
      tick()
      spans.push(...wordSpans(text, word, config))
    }
    for (const [start, end] of withoutOverlaps(spans)) found('This word or phrase is on the banned list.', at, start, end)
  }
}

function regex({ config, scope, posts, tick, found }) {
  const pattern = compilePattern(config.pattern, config.ignore_case)
  const wanted = config.must === 'match'
  let some = false
  for (const at of posts) {
    tick()
    const matcher = pattern.matcher(textOf(at.post))
    if (wanted) {
      const hit = matcher.find()
      some ||= hit
      if (!hit && scope !== 'thread') found('This post must match the pattern, and it does not.', at)
      continue
    }
    let empty = false // a pattern such as `x*` matches nothing at every position: one finding says it
    while (matcher.find()) {
      const [start, end] = [matcher.start(), matcher.end()]
      if (start < end || !empty) found('This text matches a pattern that is not allowed.', at, start, end)
      empty ||= start === end
      tick()
    }
  }
  if (wanted && scope === 'thread' && !some) found('At least one post must match the pattern, and none does.', null)
}

function maxLength({ config, posts, tick, found }) {
  for (const at of posts) {
    tick()
    const length = xLength(textOf(at.post))
    if (length > config.max) found(`This post has ${length} characters. The limit is ${config.max}.`, at)
  }
}

// Endings that are common in posts. Those that are also everyday words (me, link, page, news) are left out: "trust.me" is more often a
// missing space than a domain.
const DOMAIN_ENDINGS = new Set(
  'com net org edu gov io co ai dev app tv gg xyz info biz il uk eu de fr nl ca au jp ch se'.split(' ')
)

/** The domains written with no https:// or www., as [start, end). Domains inside an address or an email, and file names after a slash, are left out. */
function bareDomains(text) {
  const links = urlSpans(text)
  const spans = []
  for (const hit of text.matchAll(/[A-Za-z0-9.-]+/g)) {
    const name = hit[0].replace(/^[.-]+/, '')
    const start = hit.index + hit[0].length - name.length
    const domain = name.replace(/[.-]+$/, '')
    const end = start + domain.length
    const labels = domain.split('.')
    if (labels.length < 2 || labels.includes('') || !DOMAIN_ENDINGS.has(labels.at(-1).toLowerCase())) continue
    if ('@/'.includes(text[start - 1] ?? ' ') || text[end] === '@' || links.some((link) => start < link.end && end > link.start)) continue
    spans.push([start, end])
  }
  return spans
}

// Not the long dash: at the start of a line it is more often a line of dialogue or the name after a quote.
const BULLET = /^([ \t]*)([-*•‣⁃·∙▪▫●○◦–→➤►▶✅✔✓☑]|👉|🔹|🔸)\uFE0F?(?=[ \t])/gmu
const plainMarker = (marker) => marker.replaceAll('\uFE0F', '')

/** Where any of `markers` is in the text, as [start, end). */
function markerSpans(text, markers) {
  const spans = []
  for (const marker of markers) for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + marker.length)) spans.push([at, at + marker.length])
  return withoutOverlaps(spans)
}

/** An assert that looks at one post at a time: `check(post text, at, run)` is called for each post in scope. */
const eachPost = (check) => (run) => {
  for (const at of run.posts) {
    run.tick()
    check(textOf(at.post), at, run)
  }
}

const ASSERT_CHECKS = {
  no_empty_posts: eachPost((text, at, { found }) => {
    if (text.trim() === '' && !hasImages(at.post) && !hasQuote(at.post)) found('This post is empty.', at)
  }),
  no_bare_domains: eachPost((text, at, { found }) => {
    for (const [start, end] of bareDomains(text)) found('This domain has no https:// before it.', at, start, end)
  }),
  no_image_with_quote: eachPost((_text, at, { found }) => {
    if (hasImages(at.post) && hasQuote(at.post)) found('This post has both an image and a quoted post.', at)
  }),
  bullet_style: eachPost((text, at, { config, found }) => {
    for (const hit of text.matchAll(BULLET)) {
      const start = hit.index + hit[1].length
      if (hit[2] !== plainMarker(config.marker)) found(`Lists use ${config.marker} as their bullet.`, at, start, hit.index + hit[0].length)
    }
  }),
  // The marker says that the thread goes on, so the last post of the thread never needs one.
  continuation_marker: eachPost((text, at, { config, total, found }) => {
    const spans = markerSpans(text, config.markers)
    if (config.presence === 'forbidden') for (const [start, end] of spans) found('This continuation marker is not allowed.', at, start, end)
    else if (spans.length === 0 && at.index < total - 1) found(`This post needs a continuation marker: ${config.markers.join(' ')}`, at)
  }),
  max_lines: eachPost((text, at, { config, found }) => {
    const lines = text.split('\n').length
    if (lines > config.value) found(`This post has ${lines} lines. The limit is ${config.value}.`, at)
  }),
  min_posts: ({ config, total, found }) => {
    if (total < config.value) found(`The thread has ${total} posts. It needs at least ${config.value}.`, null)
  },
  max_posts: ({ config, total, found }) => {
    if (total > config.value) found(`The thread has ${total} posts. The limit is ${config.value}.`, null)
  },
  no_open_marks: ({ scope, posts, marks, found }) => {
    for (const mark of marks) {
      const at = posts.find((one) => one.post?.id === mark.post_id)
      if (at && (mark.status === 'ok' || mark.status === 'moved')) found('This mark is still open.', at, mark.start, mark.end)
      else if (at) found('A mark is still open, and the text it was on changed.', at)
      else if (mark.status === 'gone' && (scope === 'post' || scope === 'thread')) found('A mark is still open, and its post was removed.', null)
    }
  }
}

const MATCHER_CHECKS = { banned_words: bannedWords, regex, max_length: maxLength, structure: (run) => ASSERT_CHECKS[run.config.assert](run) }

// ---- The check ---------------------------------------------------------------------------------------------------

const orLast = (index) => index ?? Number.MAX_SAFE_INTEGER
const byPlace = (a, b) => orLast(a.post_index) - orLast(b.post_index) || (a.start ?? -1) - (b.start ?? -1)

/**
 * Runs every enabled rule on a draft ({ posts }). `openMarks` are its marks as `marksOf` (src/utils/markAnchor.js) gives them, or null when
 * marks are not available. `deadline` is the time (of performance.now) at which it stops, and
 * `maxFindings` the number of findings at which it does. The answer:
 * - findings: what broke a mechanical rule, in post order. `post_index` starts at 1; `start` and `end` are UTF-16 offsets of the stored
 *   text and `match` is the text between them. A finding with no place in the text has null in all three; one about the thread has no post.
 * - questions: the question rules that apply, for a judge. `post_ids` is null when the question is about the whole thread.
 * - unfinished: rules that ran out of time, or of room for findings. They may have broken more than is listed, so they never count as passed.
 */
export function runRules(rules, draft, { openMarks = null, maxFindings = MAX_FINDINGS, now = clock, deadline = now() + BUDGET_MS } = {}) {
  const posts = Array.isArray(draft?.posts) ? draft.posts : []
  const findings = []
  const questions = []
  const unfinished = []
  let truncated = false
  const tick = () => {
    if (truncated || now() > deadline) throw new Stop()
  }
  const check = (rule, covered) => {
    const found = (message, at, start = null, end = null) => {
      if (findings.length === maxFindings) {
        truncated = true
        throw new Stop()
      }
      findings.push({
        rule_id: rule.id, title: rule.title, severity: rule.severity, post_id: at?.post?.id ?? null, post_index: at ? at.index + 1 : null,
        start, end, match: start === null ? null : textOf(at.post).slice(start, end), message
      })
    }
    tick()
    MATCHER_CHECKS[rule.config.matcher]({ config: rule.config, scope: rule.scope, posts: covered, total: posts.length, marks: openMarks ?? [], tick, found })
  }

  const mechanical = []
  for (const rule of rules.filter((one) => one.enabled)) {
    const covered = inScope(posts, rule.scope)
    if (rule.check_type === 'deterministic') mechanical.push([rule, covered])
    else if (covered.length > 0) questions.push({ rule_id: rule.id, title: rule.title, severity: rule.severity, scope: rule.scope, question: rule.config.question, post_ids: rule.scope === 'thread' ? null : covered.map(({ post }) => post?.id ?? null) })
  }
  // Patterns go last: they are the slowest, so they take no time from the other rules.
  const isPattern = ([rule]) => Number(rule.config.matcher === 'regex')
  for (const [rule, covered] of mechanical.sort((a, b) => isPattern(a) - isPattern(b))) {
    try {
      check(rule, covered)
    } catch (error) {
      if (!(error instanceof Stop || error instanceof PatternError)) throw error
      unfinished.push(rule.id)
    }
  }
  const errors = findings.filter((one) => one.severity === 'error').length
  return { findings: findings.sort(byPlace), questions, counts: { errors, warnings: findings.length - errors }, truncated, unfinished }
}

// ---- Rule tests --------------------------------------------------------------------------------------------------

/**
 * What a mechanical rule says about each of its examples: 'pass', 'fail', or null when it did not finish. A disabled rule is tested too.
 * All examples share one `deadline`; a caller that tests many rules passes the same one for each.
 */
export function runExamples(rule, { now = clock, deadline = now() + BUDGET_MS } = {}) {
  return rule.examples.map((example) => {
    const posts = example.posts.map((text, i) => ({ id: String(i + 1), text }))
    const marked = inScope(posts, rule.scope)[0]?.post.id
    const openMarks = Array.from({ length: example.open_marks ?? 0 }, () => ({ post_id: marked, status: 'stale' }))
    const { findings, unfinished } = runRules([{ ...rule, enabled: true }], { posts }, { now, deadline, openMarks, maxFindings: 1 })
    if (findings.length > 0) return 'fail'
    return unfinished.length > 0 ? null : 'pass'
  })
}

/**
 * Counts how a rule did on its examples. `results[i]` is what it said about example i: 'pass', 'fail' or 'not_applicable'; anything else
 * is no answer. caught and missed count the examples that should fail, passed and false_alarms the ones that should pass, and unscored
 * those with no answer. not_applicable catches nothing and accuses nothing: missed on a fail example, passed on a pass example.
 */
export function scoreExamples(rule, results) {
  const score = { caught: 0, missed: 0, passed: 0, false_alarms: 0, unscored: 0 }
  rule.examples.forEach(({ expect }, i) => {
    if (!['pass', 'fail', 'not_applicable'].includes(results[i])) score.unscored++
    else if (expect === 'fail') score[results[i] === 'fail' ? 'caught' : 'missed']++
    else score[results[i] === 'fail' ? 'false_alarms' : 'passed']++
  })
  return score
}
