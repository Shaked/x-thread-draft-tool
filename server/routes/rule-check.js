// Checking a draft against the user's writing rules, and testing the rules on their own examples (#1053; docs/features/writing-rules.md).
// The app answers the mechanical rules itself (src/utils/writingRules/engine.js). The question rules are for a judge: these routes hand
// the questions out, and store what the judge answered. An answer quotes the draft, so it is sealed like draft text, and a lock deletes it.
import { createHash } from 'node:crypto'
import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { canonicalId, openDraft, readValues } from '../data-keys.js'
import { seal } from '../data-crypto.js'
import { marksOf } from '../../src/utils/markAnchor.js'
import { runExamples, runRules, scoreExamples } from '../../src/utils/writingRules/engine.js'
import { RULE_LIMITS } from '../../src/utils/writingRules/format.js'
import { MARKS_COLUMNS, openMarks, ownerSession } from './marks.js'
import { isUuid, notFound } from './drafts.js'
import { READ_RULES, openRules, refuseUnlessOn, ruleSealer, rulesColumns, rulesSession } from './writing-rules.js'

const RESULTS = ['pass', 'fail', 'not_applicable']
const MAX_VERDICTS = 120 // every rule an account can have, the defaults too
const MAX_FAILURES = 200
const MAX_NOTE = 1000 // characters of evidence, and of feedback
const MAX_TEST_RULES = 20
const MAX_TEXTS = 25
const MAX_TEXT = 4000 // the longest post a draft can hold
const TEST_MS = 1000 // for all the rules of one test
const LOCKED = 'This draft is locked. The check works only on drafts that are not locked.'
const RULE_CHANGED = 'is not a question of this draft at this version: the rule changed, or it is gone or turned off. Read the check again.'

// The draft, the rules, the marks and the stored answers, in one statement.
const READ_CHECK = `select d.id, d.title, d.posts, d.locked, d.version, ${rulesColumns('d.user_id')}, ${MARKS_COLUMNS},
  coalesce((select jsonb_agg(jsonb_build_object('rule_ref', v.rule_ref, 'judge', v.judge, 'rule_version', v.rule_version, 'body', v.body, 'created_at', v.created_at) order by v.created_at, v.judge)
    from draft_rule_verdicts v where v.draft_id = d.id), '[]'::jsonb) as verdicts
  from drafts d where d.id = $1 and d.user_id = $2`
const LOCK_DRAFT = 'select d.id from drafts d where d.id = $1 and d.user_id = $2 for update of d'
const WRITE_VERDICTS = `insert into draft_rule_verdicts (draft_id, user_id, rule_ref, judge, rule_version, body)
  select $1, $2, x.rule_ref, x.judge, x.rule_version, x.body from jsonb_to_recordset($3::jsonb) as x(rule_ref text, judge text, rule_version int, body text)
  on conflict (draft_id, rule_ref, judge) do update set rule_version = excluded.rule_version, body = excluded.body, created_at = now()
  returning rule_ref, judge, rule_version, created_at`
// Only when the rule is still at the version that was tested.
const WRITE_TESTS = `update writing_rules r set test_result = coalesce(r.test_result, '{}'::jsonb) || jsonb_build_object(x.judge, x.result)
  from jsonb_to_recordset($2::jsonb) as x(id uuid, version int, judge text, result jsonb) where r.user_id = $1 and r.id = x.id and r.version = x.version`

const bad = (message) => new HttpError(400, message)
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const where = (session, draftId, ruleId) => ({ userId: session.uid, draftId: canonicalId(draftId), postId: ruleId, field: 'ruleVerdict' })
const isQuestion = (rule) => rule.check_type === 'llm_eval'

/** Who answered: the client family of an AI app, or how the caller signed in. Never 'jev' or 'app', which are the server's own. */
const judgeOf = (session) => session.family ?? { session: 'web', 'ci-oidc': 'ci' }[session.via] ?? 'api'

/** An object that has only the given keys, or a 400 that names the item. */
function checkedObject(value, item, keys) {
  if (!isObject(value)) throw bad(`${item} must be a JSON object`)
  const unknown = Object.keys(value).find((key) => !keys.includes(key))
  if (unknown !== undefined) throw bad(`${item} takes only ${keys.join(', ')}`)
  return value
}

function checkedList(value, item, min, max) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw bad(`${item} must be a list of ${min} to ${max} items`)
  return value
}

/** An id as the server writes it: a uuid in lower case. */
const ruleIdOf = (id) => (isUuid(id) ? id.toLowerCase() : id)

/** The rule_id, rule_version and result that every answer has. */
function checkedAnswer(value, item, keys) {
  checkedObject(value, item, ['rule_id', 'rule_version', 'result', ...keys])
  if (typeof value.rule_id !== 'string') throw bad(`${item}.rule_id must be the id of a writing rule`)
  if (!Number.isInteger(value.rule_version)) throw bad(`${item}.rule_version must be the version of the rule that you judged`)
  if (!RESULTS.includes(value.result)) throw bad(`${item}.result must be one of ${RESULTS.join(', ')}`)
  return { ...value, rule_id: ruleIdOf(value.rule_id) }
}

// ---- The check of a draft ----------------------------------------------------------------------------------------

/** The posts a question is about: null (the whole thread) or the ids of the posts in its scope. */
const postsOf = (draft, postIds) => (postIds === null ? draft.posts : draft.posts.filter((post) => postIds.includes(post?.id)))

/** Changes when anything that a judge of these posts looked at changes: text, order, images (an address or { url }) or the embedded post. */
const digestOf = (posts) =>
  createHash('sha256').update(JSON.stringify(posts.map((post) => [post?.id, post?.text ?? '', (post?.images ?? []).map((image) => image?.url ?? image), post?.embeddedTweet ?? null]))).digest('base64url')

/** The row of READ_CHECK, opened, or the refusal: 404 (another user's draft too), 403 when the flag is off, 409 locked. */
async function openCheck(session, stored, run = query) {
  if (!stored) throw notFound()
  refuseUnlessOn(stored)
  if (stored.locked) throw new HttpError(409, LOCKED, 'locked')
  const draft = await openDraft(session, stored, run)
  const rules = await openRules(session, stored.rules, run)
  const { questions } = runRules(rules.filter(isQuestion), draft)
  return { stored, draft, rules, questions: questions.map((one) => ({ ...one, rule_version: rules.find((rule) => rule.id === one.rule_id).version })) }
}

/** A stored answer as the API shows it. With a current one, `posts` has the result of each post in scope: a post with no failure passed. */
function shownAnswer({ rule_version, judge, created_at: at, body }, question, draft) {
  const { result, failures, digest } = body
  const current = rule_version === question.rule_version && digest === digestOf(postsOf(draft, question.post_ids))
  const failed = new Set(failures.map((one) => one.post_id))
  const posts = current && question.post_ids ? question.post_ids.map((id) => ({ post_id: id, result: result === 'fail' && !failed.has(id) ? 'pass' : result })) : null
  return { judge, rule_version, status: current ? 'current' : 'outdated', result, failures, posts, answered_at: new Date(at).toISOString() }
}

/** The whole check: what the app found, and every question with its answers. `verdicts` are stored answers with their body opened. */
async function checkAnswer(session, { stored, draft, rules, questions }, verdicts) {
  const openMarkList = stored.marks_flag === 'on' ? marksOf(draft.posts, await openMarks(session, stored.id, stored.marks)) : null
  const { findings, counts, truncated, unfinished } = runRules(rules.filter((rule) => !isQuestion(rule)), draft, { openMarks: openMarkList })
  const answered = questions.map((question) => ({ ...question, answers: verdicts.filter((one) => one.rule_ref === question.rule_id).map((one) => shownAnswer(one, question, draft)) }))
  const unanswered = answered.filter((one) => !one.answers.some((answer) => answer.status === 'current')).map((one) => one.rule_id)
  return json({ draft_id: stored.id, version: stored.version, findings, counts, truncated, unfinished, questions: answered, unanswered })
}

async function openVerdicts(session, draftId, verdicts, run = query) {
  const bodies = await readValues(session, verdicts.map((one) => [one.body, where(session, draftId, one.rule_ref)]), run)
  return verdicts.map((one, i) => ({ ...one, body: JSON.parse(bodies[i]) }))
}

/** GET /api/drafts/:id/rule-check */
async function readCheck({ request, params }) {
  const session = await ownerSession(request, params)
  const { rows } = await query(READ_CHECK, [params.id, session.uid])
  const check = await openCheck(session, rows[0])
  return checkAnswer(session, check, await openVerdicts(session, params.id, rows[0].verdicts))
}

/** The answers of a body, checked as far as the body alone tells. */
function checkedVerdicts(body) {
  checkedObject(body, 'Body', ['version', 'verdicts'])
  if (!Number.isInteger(body.version)) throw bad('version must be the draft version that you judged')
  const seen = new Set()
  return checkedList(body.verdicts, 'verdicts', 1, MAX_VERDICTS).map((verdict, i) => {
    const item = `verdicts[${i}]`
    const { rule_id: ruleId, rule_version: ruleVersion, result, failures = [] } = checkedAnswer(verdict, item, ['failures'])
    if (seen.has(ruleId)) throw bad(`${item} names a rule that is already in this request`)
    seen.add(ruleId)
    checkedList(failures, `${item}.failures`, 0, MAX_FAILURES)
    if ((result === 'fail') !== failures.length > 0) throw bad(`${item}.failures must have an item when the result is fail, and none otherwise`)
    return { item, ruleId, ruleVersion, result, failures: failures.map((failure, j) => checkedFailure(failure, `${item}.failures[${j}]`)) }
  })
}

function checkedFailure(failure, item) {
  const { post_id: postId = null, evidence = '', feedback } = checkedObject(failure, item, ['post_id', 'evidence', 'feedback'])
  if (postId !== null && typeof postId !== 'string') throw bad(`${item}.post_id must be the id of a post`)
  if (typeof evidence !== 'string' || evidence.length > MAX_NOTE) throw bad(`${item}.evidence must be text of at most ${MAX_NOTE} characters`)
  if (typeof feedback !== 'string' || feedback.trim() === '' || feedback.length > MAX_NOTE) throw bad(`${item}.feedback must be text of 1 to ${MAX_NOTE} characters`)
  return { item, post_id: postId, evidence, feedback }
}

/** The answer against the draft: the rule as it was judged, posts that are in its scope, and evidence that is really there. */
function answerFor({ item, ruleId, ruleVersion, result, failures }, { draft, questions }) {
  const question = questions.find((one) => one.rule_id === ruleId)
  if (!question || question.rule_version !== ruleVersion) throw new HttpError(409, `${item} ${RULE_CHANGED}`, 'rule_changed')
  const covered = postsOf(draft, question.post_ids)
  for (const { item: at, post_id: postId, evidence } of failures) {
    const about = covered.filter((post) => post?.id === postId)
    if (about.length === 0 && (postId !== null || question.post_ids !== null)) throw bad(`${at}.post_id must be the id of a post that the rule covers`)
    // This stops an invented quote. A failure with nothing to quote (a picture, something missing) sends none.
    if (!(postId === null ? covered : about).some((post) => (post?.text ?? '').includes(evidence))) throw bad(`${at}.evidence must be the exact words of the post, or empty`)
  }
  const body = { result, failures: failures.map(({ post_id, evidence, feedback }) => ({ post_id, evidence, feedback })), digest: digestOf(covered) }
  return { rule_ref: ruleId, rule_version: ruleVersion, body }
}

/** POST /api/drafts/:id/rule-check/verdicts with { version, verdicts }: replaces this judge's answers to the rules sent, all or nothing. */
async function writeVerdicts({ request, params }) {
  const session = await ownerSession(request, params)
  const body = await readJson(request)
  const sent = checkedVerdicts(body)
  const judge = judgeOf(session)
  // Before the transaction, which holds the pool's one connection (as in server/routes/marks.js).
  const sealer = await ruleSealer(session)
  const { check, verdicts } = await transaction(async (q) => {
    // The lock comes first and the read is its own statement: under Read Committed it then sees the draft as the lock found it.
    await q(LOCK_DRAFT, [params.id, session.uid])
    const { rows } = await q(READ_CHECK, [params.id, session.uid])
    const opened = await openCheck(session, rows[0], q)
    if (opened.stored.version !== body.version) throw new HttpError(412, `The draft changed since you read it. It is now version ${opened.stored.version}: read the check again.`, 'draft_changed')
    const answers = sent.map((verdict) => ({ ...answerFor(verdict, opened), judge }))
    const before = await openVerdicts(session, params.id, rows[0].verdicts, q)
    const stored = await Promise.all(answers.map(async (answer) => {
      const text = JSON.stringify(answer.body)
      return { ...answer, body: sealer ? await seal(sealer, where(session, params.id, answer.rule_ref), text) : text }
    }))
    const { rows: written } = await q(WRITE_VERDICTS, [params.id, session.uid, JSON.stringify(stored)])
    const replaced = (one) => one.judge === judge && answers.some((answer) => answer.rule_ref === one.rule_ref)
    const now = answers.map((answer) => ({ ...answer, created_at: written.find((one) => one.rule_ref === answer.rule_ref).created_at }))
    return { check: opened, verdicts: [...before.filter((one) => !replaced(one)), ...now] }
  })
  return checkAnswer(session, check, verdicts)
}

// ---- Text that is not a draft ------------------------------------------------------------------------------------

/** POST /api/writing-rules/check with { posts: [text] }. Stores nothing. */
async function checkTexts({ request }) {
  const session = await rulesSession(request)
  const { posts } = checkedObject(await readJson(request), 'Body', ['posts'])
  checkedList(posts, 'posts', 1, MAX_TEXTS).forEach((text, i) => {
    if (typeof text !== 'string' || text.length > MAX_TEXT) throw bad(`posts[${i}] must be text of at most ${MAX_TEXT} characters`)
  })
  const { rows } = await query(READ_RULES, [session.uid])
  refuseUnlessOn(rows[0])
  const rules = await openRules(session, rows[0].rules)
  const { questions, ...result } = runRules(rules, { posts: posts.map((text, i) => ({ id: String(i + 1), text })) })
  return json({ ...result, questions: questions.map((one) => ({ ...one, rule_version: rules.find((rule) => rule.id === one.rule_id).version })) })
}

// ---- Testing rules on their examples -----------------------------------------------------------------------------

/** { ids, verdicts } of a body: which rules to test, and the answers of a judge by rule id. */
function checkedTest(body) {
  checkedObject(body, 'Body', ['ids', 'verdicts'])
  const { verdicts = [] } = body
  const ids = body.ids === undefined ? undefined : checkedList(body.ids, 'ids', 1, MAX_TEST_RULES).map((id, i) => {
    if (typeof id !== 'string') throw bad(`ids[${i}] must be the id of a writing rule`)
    return ruleIdOf(id)
  })
  const byRule = new Map()
  checkedList(verdicts, 'verdicts', 0, MAX_TEST_RULES * RULE_LIMITS.examples).forEach((verdict, i) => {
    const item = `verdicts[${i}]`
    const { rule_id: ruleId, rule_version: ruleVersion, example_index: index, result } = checkedAnswer(verdict, item, ['example_index'])
    if (!Number.isInteger(index) || index < 0) throw bad(`${item}.example_index must be the example_index you were given`)
    const answers = byRule.get(ruleId) ?? []
    if (answers.some((one) => one.index === index)) throw bad(`${item} answers an example that is already in this request`)
    byRule.set(ruleId, [...answers, { item, ruleVersion, index, result }])
  })
  if (ids && [...byRule.keys()].some((id) => !ids.includes(id))) throw bad('verdicts must be about the rules in ids')
  if (byRule.size > MAX_TEST_RULES) throw bad(`verdicts can be about at most ${MAX_TEST_RULES} rules`)
  return { ids: ids ? [...new Set(ids)] : byRule.size > 0 ? [...byRule.keys()] : undefined, byRule }
}

/** The results of one question rule, in the order of its examples, from the answers of a judge. */
function judgedResults(rule, answers) {
  const results = rule.examples.map(() => null)
  for (const { item, ruleVersion, index, result } of answers) {
    if (!isQuestion(rule)) throw bad(`${item}: the app answers this rule itself`)
    if (ruleVersion !== rule.version) throw new HttpError(409, `${item}: this rule changed since you read it. It is now version ${rule.version}: test it again.`, 'rule_changed')
    if (index >= results.length) throw bad(`${item}.example_index must be the example_index you were given`)
    results[index] = result
  }
  return results
}

const scored = (rule, judge, results) => ({
  rule_id: rule.id, rule_version: rule.version, title: rule.title, judge, score: scoreExamples(rule, results),
  examples: rule.examples.map(({ expect }, i) => ({ example_index: i, expect, result: results[i] }))
})

/** A question with its examples, and not what each should give: a judge must not see the answer. */
const forJudge = (rule) => ({
  rule_id: rule.id, rule_version: rule.version, title: rule.title, scope: rule.scope, question: rule.config.question,
  examples: rule.examples.map(({ posts }, i) => ({ example_index: i, posts }))
})

/**
 * POST /api/writing-rules/test with { ids?, verdicts? }. The app scores its own rules at once. A question comes back with its examples,
 * and a second call with the answers scores it. With no ids it takes the first rules that are on; `not_tested` has the ids of the rest.
 */
async function testRules({ request }) {
  const session = await rulesSession(request)
  const { ids, byRule } = checkedTest(await readJson(request))
  const { rows } = await query(READ_RULES, [session.uid])
  refuseUnlessOn(rows[0])
  const rules = await openRules(session, rows[0].rules)
  const missing = ids?.find((id) => !rules.some((rule) => rule.id === id))
  if (missing !== undefined) throw new HttpError(404, `${byRule.get(missing)?.[0].item ?? `ids[${ids.indexOf(missing)}]`} is not a writing rule of this account`)
  const wanted = ids ? ids.map((id) => rules.find((rule) => rule.id === id)) : rules.filter((rule) => rule.enabled)
  const tested = wanted.slice(0, MAX_TEST_RULES)

  const deadline = performance.now() + TEST_MS
  const results = []
  const questions = []
  for (const rule of tested) {
    const answers = byRule.get(rule.id)
    if (answers) results.push([rule, scored(rule, judgeOf(session), judgedResults(rule, answers))])
    else if (isQuestion(rule)) questions.push(forJudge(rule))
    else results.push([rule, scored(rule, 'app', runExamples(rule, { deadline }))])
  }
  // Kept only for a rule that has text of its own: an unchanged default has nothing to compare over time.
  const kept = results.filter(([rule]) => rule.default_key === null || rule.changed)
    .map(([rule, { judge, score }]) => ({ id: rule.rowId, version: rule.rowVersion, judge, result: { ...score, rule_version: rule.version, tested_at: new Date().toISOString() } }))
  if (kept.length > 0) await query(WRITE_TESTS, [session.uid, JSON.stringify(kept)])
  return json({ results: results.map(([, result]) => result), questions, not_tested: wanted.slice(MAX_TEST_RULES).map((rule) => rule.id) })
}

export const ruleCheckRoutes = [
  { method: 'POST', path: '/writing-rules/check', handler: checkTexts, ci: true },
  { method: 'POST', path: '/writing-rules/test', handler: testRules, ci: true },
  { method: 'GET', path: '/drafts/:id/rule-check', handler: readCheck, ci: true },
  { method: 'POST', path: '/drafts/:id/rule-check/verdicts', handler: writeVerdicts, ci: true }
]
