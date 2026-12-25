// Checking a draft against the user's writing rules, and testing the rules on their own examples (#1053; docs/features/writing-rules.md).
// The app answers the mechanical rules itself (src/utils/writingRules/engine.js). The question rules are for a judge: these routes hand
// the questions out, and store what the judge answered. An answer quotes the draft, so it is sealed like draft text, and a lock deletes it.
// The caller can be the judge, or can ask for Jev (server/judge/jev.js). Only then does text leave for an outside service.
import { createHash } from 'node:crypto'
import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { canonicalId, openDraft, readValues } from '../data-keys.js'
import { seal } from '../data-crypto.js'
import { marksOf } from '../../src/utils/markAnchor.js'
import { deciding } from '../../src/utils/writingRules/check.js'
import { runExamples, runRules, scoreExamples } from '../../src/utils/writingRules/engine.js'
import { DEFAULT_FIX_ATTEMPTS, RULE_LIMITS } from '../../src/utils/writingRules/format.js'
import { judge as askJev, judgeOn } from '../judge/jev.js'
import { countJudgeCalls } from '../judge/limits.js'
import { withQuotedText } from '../judge/quoted.js'
import { jevQuestion, judgeExamples, overall } from '../judge/rules.js'
import { linkOrigin, signPosts } from '../image-links.js'
import { isQuotedPost } from '../tweet-url.js'
import { MARKS_COLUMNS, openMarks, ownerSession } from './marks.js'
import { isUuid, notFound } from './drafts.js'
import { LOCK_USER, READ_RULES, WRITE_RULES, openPresets, openRules, presetRules, presetsRow, refuseUnlessOn, ruleSealer, rulesColumns, rulesSession } from './writing-rules.js'

const RESULTS = ['pass', 'fail', 'not_applicable']
const MAX_VERDICTS = 120 // every rule an account can have, the defaults too
const MAX_FAILURES = 200
const MAX_NOTE = 1000 // characters of evidence, and of feedback
const MAX_TEST_RULES = 20
const MAX_TEXTS = 25
const MAX_TEXT = 4000 // the longest post a draft can hold
const TEST_MS = 1000 // for all the rules of one test
const LOCKED = 'This draft is locked. The check works only on drafts that are not locked.'
const RULE_CHANGED = 'is not a question of this draft at this version: the rule changed, it is gone or turned off, or it is not of the preset of this check. Read the check again.'

// The draft, the rules, the marks and the stored answers, in one statement.
const READ_CHECK = `select d.id, d.title, d.posts, d.locked, d.version, d.rules_preset, ${rulesColumns('d.user_id')}, ${MARKS_COLUMNS},
  coalesce((select jsonb_agg(jsonb_build_object('rule_ref', v.rule_ref, 'judge', v.judge, 'rule_version', v.rule_version, 'body', v.body, 'created_at', v.created_at) order by v.created_at, v.judge)
    from draft_rule_verdicts v where v.draft_id = d.id), '[]'::jsonb) as verdicts
  from drafts d where d.id = $1 and d.user_id = $2`
// Waits for a change of the user's rules (LOCK_USER in writing-rules.js), so an answer is never stored for a rule that changes meanwhile.
const HOLD_RULES = 'select u.id from users u where u.id = $1 for share'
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

/** A post with something that a judge may not be able to open: an image or a quoted post. Jev never sees an image, and a quoted post only when X gave its words. */
const hasAttached = (post) => (post?.images ?? []).length > 0 || Boolean(post?.embeddedTweet)

/** The posts a question is about: null (the whole thread) or the ids of the posts in its scope. */
const postsOf = (draft, postIds) => (postIds === null ? draft.posts : draft.posts.filter((post) => postIds.includes(post?.id)))

/** Changes when anything that a judge of these posts looked at changes: text, order, images (an address or { url }) or the embedded post. */
const digestOf = (posts) =>
  createHash('sha256').update(JSON.stringify(posts.map((post) => [post?.id, post?.text ?? '', (post?.images ?? []).map((image) => image?.url ?? image), post?.embeddedTweet ?? null]))).digest('base64url')

/**
 * The row of READ_CHECK, opened, or the refusal: 404 (another user's draft too), 403 when the flag is off, 409 locked. The rules are
 * those of one preset: the one named in `preset`, or else the one the draft is attached to, which is the default one until it is set.
 */
async function openCheck(session, stored, preset, run = query) {
  if (!stored) throw notFound()
  refuseUnlessOn(stored)
  if (stored.locked) throw new HttpError(409, LOCKED, 'locked')
  const draft = await openDraft(session, stored, run)
  const all = await openRules(session, stored.rules, run)
  const kept = await openPresets(session, stored.rules, run)
  const chosen = presetRules(all, kept, preset ?? kept.find((one) => one.id !== undefined && one.id === stored.rules_preset)?.name)
  const { rules } = chosen
  const { questions } = runRules(rules.filter(isQuestion), draft)
  return { stored, draft, rules, ...presetNote(chosen), questions: questions.map((one) => ({ ...one, rule_version: rules.find((rule) => rule.id === one.rule_id).version })) }
}

/**
 * What a check says about presets: the one it used, and with more than one in the account every name, the default one first. With it
 * the settings of that preset for an AI app: the language of the writing when it has one, and how many times to fix and check again.
 */
function presetNote({ preset, list }) {
  return {
    preset: preset.name, ...(list.length > 1 ? { presets: list.map((one) => one.name) } : {}),
    ...(preset.language ? { language: preset.language } : {}), fix_attempts: preset.fix_attempts ?? DEFAULT_FIX_ATTEMPTS
  }
}

/** GET /api/drafts/:id/rule-check/preset: the preset the draft is attached to. Works for a locked draft too, which the browser checks. */
async function readPreset({ request, params }) {
  const session = await ownerSession(request, params)
  const { rows } = await query(`select d.rules_preset, ${rulesColumns('d.user_id')} from drafts d where d.id = $1 and d.user_id = $2`, [params.id, session.uid])
  if (!rows[0]) throw notFound()
  refuseUnlessOn(rows[0])
  const kept = await openPresets(session, rows[0].rules)
  const chosen = presetRules(await openRules(session, rows[0].rules), kept, kept.find((one) => one.id !== undefined && one.id === rows[0].rules_preset)?.name)
  const { preset, presets } = presetNote(chosen)
  return json({ draft_id: params.id, preset, ...(presets ? { presets } : {}) })
}

/** PUT /api/drafts/:id/rule-check/preset with { preset }: attaches the draft to a preset, so every later check uses its rules. */
async function attachPreset({ request, params }) {
  const session = await ownerSession(request, params)
  const body = checkedObject(await readJson(request), 'Body', ['preset'])
  const sealer = await ruleSealer(session)
  const name = await transaction(async (q) => {
    // Held like a change of the rules, so the list of presets does not change under the draft.
    refuseUnlessOn((await q(LOCK_USER, [session.uid])).rows[0])
    const { rows } = await q(READ_RULES, [session.uid])
    const kept = await openPresets(session, rows[0].rules, q)
    const { preset } = presetRules(await openRules(session, rows[0].rules, q), kept, body.preset ?? null)
    // A name that only rules from before the list of presets have: it joins the list now, so the draft has an id to keep.
    const id = preset.default ? null : (preset.id ?? crypto.randomUUID())
    if (id !== null && !preset.id) await q(WRITE_RULES, [session.uid, JSON.stringify([await presetsRow(session, sealer, rows[0].rules.find((row) => row.default_key === '@presets'), [...kept, { id, name: preset.name }])])])
    const done = await q('update drafts set rules_preset = $3 where id = $1 and user_id = $2 returning id', [params.id, session.uid, id])
    if (done.rows.length === 0) throw notFound()
    return preset.name
  })
  return json({ draft_id: params.id, preset: name })
}

// ---- Jev ---------------------------------------------------------------------------------------------------------

const counterOf = (session) => (calls) => countJudgeCalls(session.uid, calls)

/**
 * Asks Jev, and gives the entries of a stored answer by rule id. Each post has its own digest, so that one post can be judged again alone.
 * `thread` is the digest of the whole draft when Jev saw other posts next to it, and null when it saw this post alone.
 */
async function jevEntries(session, draft, questions, rules) {
  // The rule's description goes with its question: it can say what the question leaves out.
  const described = (one) => rules.find((rule) => rule.id === one.rule_id)?.description ?? ''
  // Jev reads only text, so it gets the words of the posts that the draft quotes from X, where X gives them.
  // Only for the posts that are asked about, and not at all when Jev is off or nothing is asked.
  const ids = questions.some((one) => one.post_ids === null) ? null : new Set(questions.flatMap((one) => one.post_ids))
  const shown = judgeOn() && questions.length > 0 ? await withQuotedText(draft.posts, ids) : draft.posts
  const answers = await askJev({ threads: [shown], questions: questions.map((one) => jevQuestion(one, draft, 0, described(one))), count: counterOf(session) })
  const alone = new Set(answers.map((one) => one.index)).size === 1 && answers[0].index !== null
  const thread = alone ? null : digestOf(draft.posts)
  const byRule = new Map()
  for (const { id, index, result, probability } of answers) {
    const post = index === null ? null : draft.posts[index]
    // `quoted`: the ids of the posts whose quoted post Jev read, so that a skip of such a post is not taken for a blind one. A quoted
    // post with a picture was not read in full, so it is not listed.
    const quoted = (post ? [shown[index]] : shown).filter((one) => one?.quotedText && !one.quotedMedia).map((one) => one.id)
    byRule.set(id, [...(byRule.get(id) ?? []), { post_id: post?.id ?? null, result, probability, digest: digestOf(post ? [post] : draft.posts), thread, ...(quoted.length > 0 ? { quoted } : {}) }])
  }
  return byRule
}

/** The entries of a stored answer of Jev that are still about this rule and this text, in post order. */
function liveEntries({ rule_version, body }, question, draft) {
  if (rule_version !== question.rule_version) return []
  const current = (id) => body.posts.find((one) => one.post_id === id && one.digest === digestOf(postsOf(draft, id === null ? null : [id])))
  return (question.post_ids ?? [null]).map(current).filter(Boolean)
}

/**
 * Jev's answer as the API shows it. It has no words, so `failures` is empty. `partial`: some posts in scope have no current result, or
 * were judged next to other posts that changed since, such as a source. Then the question is still open.
 */
function shownJev(answer, question, draft) {
  const live = liveEntries(answer, question, draft)
  const whole = digestOf(draft.posts)
  const complete = live.length === (question.post_ids?.length ?? 1) && live.every(({ thread }) => thread === null || thread === whole)
  const status = live.length === 0 ? 'outdated' : complete ? 'current' : 'partial'
  const result = overall((live.length > 0 ? live : answer.body.posts).map((one) => one.result))
  // Jev sees no image, and a quoted post only when its words could be read. When it says that a rule does not apply to a post with
  // something it did not see, the rule was not checked there.
  // For a rule about single posts that is each post it skipped, even when it passed the others.
  const skipped = question.post_ids === null ? postsOf(draft, null) : draft.posts.filter((post) => live.some((one) => one.post_id === post?.id && one.result === 'not_applicable'))
  const read = new Set(live.flatMap((one) => one.quoted ?? []))
  const blind = (post) => (post?.images ?? []).length > 0 || (Boolean(post?.embeddedTweet) && !read.has(post.id))
  const unseen = ['pass', 'not_applicable'].includes(result) && (question.post_ids !== null || result === 'not_applicable') && skipped.some(blind)
  return {
    judge: answer.judge, rule_version: answer.rule_version, status, result, failures: [], ...(unseen ? { unseen } : {}),
    probability: question.post_ids === null ? live[0]?.probability ?? null : null,
    posts: question.post_ids && live.length > 0 ? live.map(({ post_id, result, probability }) => ({ post_id, result, probability })) : null,
    answered_at: new Date(answer.created_at).toISOString()
  }
}

/** A stored answer as the API shows it. With a current one, `posts` has the result of each post in scope: a post with no failure passed. */
function shownAnswer(answer, question, draft) {
  if (answer.judge === 'jev') return shownJev(answer, question, draft)
  const { rule_version, judge, created_at: at, body } = answer
  const { result, failures, digest, unseen } = body
  const current = rule_version === question.rule_version && digest === digestOf(postsOf(draft, question.post_ids))
  const failed = new Set(failures.map((one) => one.post_id))
  const posts = current && question.post_ids ? question.post_ids.map((id) => ({ post_id: id, result: result === 'fail' && !failed.has(id) ? 'pass' : result })) : null
  return { judge, rule_version, status: current ? 'current' : 'outdated', result, failures, posts, ...(unseen ? { unseen } : {}), answered_at: new Date(at).toISOString() }
}

/**
 * What a judge has to open to answer about a post: its images and its quoted post. A private image is a signed link of the app that
 * lives 10 minutes (#387), for a judge that is not signed in, such as an AI app; the bare private address opens for nobody.
 * A draft can hold any address a user types, and an AI app is told to open these: so only https addresses, links of this app, and
 * posts of X are listed. The post stays in the list when one is left out, so that the judge can say that it could not see it.
 */
function attachedOf(session, draft, questions, origin) {
  if (questions.length === 0) return {}
  const opens = (url) => typeof url === 'string' && (url.startsWith('https://') || url.startsWith(`${origin}/api/images/`))
  const attached = signPosts(draft.posts, origin, session.uid).flatMap((post, i) => (hasAttached(post) ? [{
    post_id: post.id, post_index: i + 1, images: (post.images ?? []).map((image) => (typeof image === 'string' ? image : image?.url)).filter(opens), quoted_post: isQuotedPost(post.embeddedTweet) ? post.embeddedTweet : null
  }] : []))
  return attached.length > 0 ? { attached } : {}
}

/** The whole check: what the app found, and every question with its answers. `verdicts` are stored answers with their body opened. */
async function checkAnswer(session, { stored, draft, rules, questions, preset, presets, language, fix_attempts }, verdicts, origin) {
  const openMarkList = stored.marks_flag === 'on' ? marksOf(draft.posts, await openMarks(session, stored.id, stored.marks)) : null
  const { findings, counts, truncated, unfinished } = runRules(rules.filter((rule) => !isQuestion(rule)), draft, { openMarks: openMarkList })
  const answered = questions.map((question) => {
    const answers = verdicts.filter((one) => one.rule_ref === question.rule_id).map((one) => shownAnswer(one, question, draft))
    // An answer with reasons decides over Jev's (docs/plans/rule-check-judges.md): Jev's current answer next to one is marked, and shown as not counted.
    const decides = deciding({ answers })
    return { ...question, answers: answers.map((one) => (one.status === 'current' && !decides.includes(one) ? { ...one, overruled: true } : one)) }
  })
  const settled = (answer) => answer.status === 'current' && answer.result !== 'unsure'
  const unanswered = answered.filter((one) => !one.answers.some(settled)).map((one) => one.rule_id)
  return json({ draft_id: stored.id, version: stored.version, findings, counts, truncated, unfinished, questions: answered, unanswered, ...attachedOf(session, draft, questions, origin), judge_on: judgeOn(), preset, ...(presets ? { presets } : {}), ...(language ? { language } : {}), fix_attempts })
}

async function openVerdicts(session, draftId, verdicts, run = query) {
  const bodies = await readValues(session, verdicts.map((one) => [one.body, where(session, draftId, one.rule_ref)]), run)
  return verdicts.map((one, i) => ({ ...one, body: JSON.parse(bodies[i]) }))
}

/** GET /api/drafts/:id/rule-check */
async function readCheck({ request, params, url }) {
  const session = await ownerSession(request, params)
  const { rows } = await query(READ_CHECK, [params.id, session.uid])
  const check = await openCheck(session, rows[0], url.searchParams.get('preset') ?? undefined)
  return checkAnswer(session, check, await openVerdicts(session, params.id, rows[0].verdicts), linkOrigin(request))
}

/** The answers of a body, checked as far as the body alone tells. */
function checkedVerdicts(body) {
  checkedObject(body, 'Body', ['version', 'verdicts', 'preset'])
  if (!Number.isInteger(body.version)) throw bad('version must be the draft version that you judged')
  const seen = new Set()
  return checkedList(body.verdicts, 'verdicts', 1, MAX_VERDICTS).map((verdict, i) => {
    const item = `verdicts[${i}]`
    const { rule_id: ruleId, rule_version: ruleVersion, result, failures = [], unseen = false } = checkedAnswer(verdict, item, ['failures', 'unseen'])
    if (seen.has(ruleId)) throw bad(`${item} names a rule that is already in this request`)
    seen.add(ruleId)
    checkedList(failures, `${item}.failures`, 0, MAX_FAILURES)
    if ((result === 'fail') !== failures.length > 0) throw bad(`${item}.failures must have an item when the result is fail, and none otherwise`)
    // The judge could not open an image or a quoted post that the rule is about: the rule is then not checked, which is not the same as not applying.
    if (typeof unseen !== 'boolean' || (unseen && result !== 'not_applicable')) throw bad(`${item}.unseen is true or false, and true only with not_applicable`)
    return { item, ruleId, ruleVersion, result, unseen, failures: failures.map((failure, j) => checkedFailure(failure, `${item}.failures[${j}]`)) }
  })
}

function checkedFailure(failure, item) {
  const { post_id: postId = null, evidence = '', feedback } = checkedObject(failure, item, ['post_id', 'evidence', 'feedback'])
  if (postId !== null && typeof postId !== 'string') throw bad(`${item}.post_id must be the id of a post`)
  if (typeof evidence !== 'string' || evidence.length > MAX_NOTE) throw bad(`${item}.evidence must be text of at most ${MAX_NOTE} characters`)
  if (typeof feedback !== 'string' || feedback.trim() === '' || feedback.length > MAX_NOTE) throw bad(`${item}.feedback must be text of 1 to ${MAX_NOTE} characters`)
  return { item, post_id: postId, evidence, feedback }
}

/**
 * The part of the evidence that is really in the posts, so that an invented quote is never stored. An AI app often shortens a quote with
 * "..." or wraps it in quotation marks: refusing the whole answer for that lost the check, so the longest piece that is there is kept, or none.
 */
function quotedIn(posts, evidence) {
  const texts = posts.map((post) => post?.text ?? '')
  const there = (words) => texts.some((text) => text.includes(words))
  if (there(evidence)) return evidence
  // At most 10 pieces are tried, and a piece of under 8 characters is too short to be a quote.
  const pieces = evidence.split(/\.{3,}|…/, 10).map((piece) => piece.replace(/^[\s"'“”‘’«»„״[\]()]+|[\s"'“”‘’«»„״[\]().]+$/g, ''))
  return pieces.filter((piece) => piece.length >= 8 && there(piece)).sort((a, b) => b.length - a.length)[0] ?? ''
}

/** The answer against the draft: the rule as it was judged, posts that are in its scope, and evidence that is really there. */
function answerFor({ item, ruleId, ruleVersion, result, unseen, failures }, { draft, questions }) {
  const question = questions.find((one) => one.rule_id === ruleId)
  if (!question || question.rule_version !== ruleVersion) throw new HttpError(409, `${item} ${RULE_CHANGED}`, 'rule_changed')
  const covered = postsOf(draft, question.post_ids)
  for (const { item: at, post_id: postId } of failures) {
    const about = covered.filter((post) => post?.id === postId)
    if (about.length === 0 && (postId !== null || question.post_ids !== null)) throw bad(`${at}.post_id must be the id of a post that the rule covers`)
  }
  if (unseen && !covered.some(hasAttached)) throw bad(`${item}.unseen is only for a rule whose posts have an image or a quoted post`)
  const body = { result, failures: failures.map(({ post_id, evidence, feedback }) => ({ post_id, evidence: quotedIn(covered.filter((post) => post_id === null || post?.id === post_id), evidence), feedback })), digest: digestOf(covered), ...(unseen ? { unseen } : {}) }
  return { rule_ref: ruleId, rule_version: ruleVersion, body }
}

function refuseOldVersion(stored, version) {
  if (stored.version !== version) throw new HttpError(412, `The draft changed since you read it. It is now version ${stored.version}: read the check again.`, 'draft_changed')
}

/**
 * Stores the answers of one judge, all or nothing, and gives the whole check. `makeAnswers(check, before)` gives { rule_ref, rule_version,
 * body } for each, or throws; it gets the draft as the lock found it, and the answers stored before.
 */
async function storeAnswers(session, draftId, { version, preset }, judge, origin, makeAnswers) {
  // Before the transaction, which holds the pool's one connection (as in server/routes/marks.js).
  const sealer = await ruleSealer(session)
  const { check, verdicts } = await transaction(async (q) => {
    // The user's row before the draft's, the order in which an account is deleted. The locks come first and
    // the read is its own statement: under Read Committed it then sees the draft and the rules as the locks found them.
    await q(HOLD_RULES, [session.uid])
    await q(LOCK_DRAFT, [draftId, session.uid])
    const { rows } = await q(READ_CHECK, [draftId, session.uid])
    const opened = await openCheck(session, rows[0], preset, q)
    refuseOldVersion(opened.stored, version)
    const before = await openVerdicts(session, draftId, rows[0].verdicts, q)
    const answers = makeAnswers(opened, before).map((answer) => ({ ...answer, judge }))
    const stored = await Promise.all(answers.map(async (answer) => {
      const text = JSON.stringify(answer.body)
      return { ...answer, body: sealer ? await seal(sealer, where(session, draftId, answer.rule_ref), text) : text }
    }))
    const { rows: written } = await q(WRITE_VERDICTS, [draftId, session.uid, JSON.stringify(stored)])
    const replaced = (one) => one.judge === judge && answers.some((answer) => answer.rule_ref === one.rule_ref)
    const now = answers.map((answer) => ({ ...answer, created_at: written.find((one) => one.rule_ref === answer.rule_ref).created_at }))
    return { check: opened, verdicts: [...before.filter((one) => !replaced(one)), ...now] }
  })
  return checkAnswer(session, check, verdicts, origin)
}

/** POST /api/drafts/:id/rule-check/verdicts with { version, verdicts }: replaces this judge's answers to the rules sent. */
async function writeVerdicts({ request, params }) {
  const session = await ownerSession(request, params)
  const body = await readJson(request)
  const sent = checkedVerdicts(body)
  return storeAnswers(session, params.id, body, judgeOf(session), linkOrigin(request), (check) => sent.map((verdict) => answerFor(verdict, check)))
}

/** The questions that a body of the judge route asks about: all, or those of `rule_ids`, and with `post_id` only about that post. */
function chosenQuestions({ post_id: postId, rule_ids: ruleIds }, { draft, questions }) {
  if (postId !== undefined && !draft.posts.some((post) => post?.id === postId)) throw bad('post_id must be the id of a post of this draft')
  const about = postId === undefined ? questions : questions.filter((one) => one.post_ids?.includes(postId)).map((one) => ({ ...one, post_ids: [postId] }))
  if (ruleIds === undefined) return about
  const chosen = checkedList(ruleIds, 'rule_ids', 1, MAX_VERDICTS).map((id, i) => {
    const question = about.find((one) => one.rule_id === ruleIdOf(id))
    if (!question) throw bad(`rule_ids[${i}] must be the id of a question in the check of this draft${postId === undefined ? '' : ' that is about this post by itself'}`)
    return question
  })
  return [...new Set(chosen)]
}

/** POST /api/drafts/:id/rule-check/judge with { version, post_id?, rule_ids? }: asks Jev now, and stores what it answers. */
async function judgeDraft({ request, params }) {
  const session = await ownerSession(request, params)
  const body = checkedObject(await readJson(request), 'Body', ['version', 'post_id', 'rule_ids', 'preset'])
  if (!Number.isInteger(body.version)) throw bad('version must be the draft version that you want to judge')
  const { rows } = await query(READ_CHECK, [params.id, session.uid])
  const read = await openCheck(session, rows[0], body.preset)
  refuseOldVersion(read.stored, body.version)
  const asked = chosenQuestions(body, read)
  // Outside a transaction: Jev can take seconds. The draft and the rules are looked at again before anything is stored.
  const entries = await jevEntries(session, read.draft, asked, read.rules)
  if (entries.size === 0) return checkAnswer(session, read, await openVerdicts(session, params.id, rows[0].verdicts), linkOrigin(request))
  return storeAnswers(session, params.id, body, 'jev', linkOrigin(request), ({ draft, questions }, before) => asked.filter((one) => entries.has(one.rule_id)).map(({ rule_id: id, rule_version: version }) => {
    const question = questions.find((one) => one.rule_id === id && one.rule_version === version)
    if (!question) throw new HttpError(409, `${id} ${RULE_CHANGED}`, 'rule_changed')
    const fresh = entries.get(id)
    const old = before.find((one) => one.judge === 'jev' && one.rule_ref === id)
    const kept = old ? liveEntries(old, question, draft).filter((one) => !fresh.some((entry) => entry.post_id === one.post_id)) : []
    return { rule_ref: id, rule_version: version, body: { posts: [...kept, ...fresh] } }
  }))
}

// ---- Text that is not a draft ------------------------------------------------------------------------------------

/** The `judge` of a body: true when the caller asks for Jev. */
function wantsJev({ judge = false }) {
  if (typeof judge !== 'boolean') throw bad('judge must be true or false')
  return judge
}

/** POST /api/writing-rules/check with { posts: [text], judge? }. Stores nothing. */
async function checkTexts({ request }) {
  const session = await rulesSession(request)
  const body = checkedObject(await readJson(request), 'Body', ['posts', 'judge', 'preset'])
  const { posts } = body
  const withJev = wantsJev(body)
  checkedList(posts, 'posts', 1, MAX_TEXTS).forEach((text, i) => {
    if (typeof text !== 'string' || text.length > MAX_TEXT) throw bad(`posts[${i}] must be text of at most ${MAX_TEXT} characters`)
  })
  const { rows } = await query(READ_RULES, [session.uid])
  refuseUnlessOn(rows[0])
  const chosen = presetRules(await openRules(session, rows[0].rules), await openPresets(session, rows[0].rules), body.preset)
  const { rules } = chosen
  const draft = { posts: posts.map((text, i) => ({ id: String(i + 1), text })) }
  const { questions: found, ...ran } = runRules(rules, draft)
  const result = { ...ran, ...presetNote(chosen) }
  const questions = found.map((one) => ({ ...one, rule_version: rules.find((rule) => rule.id === one.rule_id).version }))
  if (!withJev) return json({ ...result, questions })
  const entries = await jevEntries(session, draft, questions, rules)
  const answersTo = (one) => (entries.has(one.rule_id) ? [shownJev({ judge: 'jev', rule_version: one.rule_version, created_at: Date.now(), body: { posts: entries.get(one.rule_id) } }, one, draft)] : [])
  return json({ ...result, questions: questions.map((one) => ({ ...one, answers: answersTo(one) })) })
}

// ---- Testing rules on their examples -----------------------------------------------------------------------------

/** { ids, verdicts, judge } of a body: which rules to test, the answers of a judge by rule id, and whether to ask Jev. */
function checkedTest(body) {
  checkedObject(body, 'Body', ['ids', 'verdicts', 'judge'])
  const { verdicts = [] } = body
  const withJev = wantsJev(body)
  if (withJev && body.verdicts !== undefined) throw bad('Send verdicts, or judge: true, not both')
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
  return { ids: ids ? [...new Set(ids)] : byRule.size > 0 ? [...byRule.keys()] : undefined, byRule, withJev }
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
 * POST /api/writing-rules/test with { ids?, verdicts?, judge? }. The app scores its own rules at once. A question comes back with its
 * examples, and a second call with the answers scores it; with judge: true Jev answers it at once. With no ids it takes the first
 * rules that are on; `not_tested` has the ids of the rest.
 */
async function testRules({ request }) {
  const session = await rulesSession(request)
  const { ids, byRule, withJev } = checkedTest(await readJson(request))
  const { rows } = await query(READ_RULES, [session.uid])
  refuseUnlessOn(rows[0])
  const rules = await openRules(session, rows[0].rules)
  const missing = ids?.find((id) => !rules.some((rule) => rule.id === id))
  if (missing !== undefined) throw new HttpError(404, `${byRule.get(missing)?.[0].item ?? `ids[${ids.indexOf(missing)}]`} is not a writing rule of this account`)
  const wanted = ids ? ids.map((id) => rules.find((rule) => rule.id === id)) : rules.filter((rule) => rule.enabled)
  const tested = wanted.slice(0, MAX_TEST_RULES)

  const byJev = withJev ? await judgeExamples(tested.filter(isQuestion), counterOf(session)) : new Map()
  const deadline = performance.now() + TEST_MS
  const results = []
  const questions = []
  for (const rule of tested) {
    const answers = byRule.get(rule.id)
    if (answers) results.push([rule, scored(rule, judgeOf(session), judgedResults(rule, answers))])
    else if (byJev.has(rule.id)) results.push([rule, scored(rule, 'jev', byJev.get(rule.id))])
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
  { method: 'GET', path: '/drafts/:id/rule-check/preset', handler: readPreset, ci: true },
  { method: 'PUT', path: '/drafts/:id/rule-check/preset', handler: attachPreset, ci: true },
  { method: 'POST', path: '/drafts/:id/rule-check/verdicts', handler: writeVerdicts, ci: true },
  { method: 'POST', path: '/drafts/:id/rule-check/judge', handler: judgeDraft, ci: true }
]
