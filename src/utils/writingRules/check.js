// The check of a draft against the writing rules (#1053 Task 7), in the words the editor's panel shows.

const RESULTS = { pass: 'Passed', fail: 'Failed', unsure: 'Not sure', not_applicable: 'Does not apply' }
const TONES = { pass: 'success', fail: 'danger', unsure: 'warning', not_applicable: 'neutral' }
const JUDGES = { jev: 'Jev', 'mcp:claude': 'Claude', 'mcp:chatgpt': 'ChatGPT', 'mcp:grok': 'Grok' }

/** The findings by post, in post order; those about the whole thread are last, with `index` null. */
export function findingsByPost(findings) {
  const indexes = [...new Set(findings.map((one) => one.post_index))]
  return indexes.map((index) => ({ index, findings: findings.filter((one) => one.post_index === index) }))
}

const PASS = (probability) => `${Math.round(probability * 100)}%`
const many = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Jev has no words, only how likely "yes" is: a row for the whole thread or for one post, and one row with the posts when there are more. */
function jevRows({ result, probability, posts }, placeOf) {
  const whole = { post_id: null, post_index: null, quote: '' }
  if (!posts) return result === 'fail' ? [{ ...whole, text: `Failed. The chance that it passes is ${PASS(probability ?? 0)}.` }] : result === 'unsure' ? [{ ...whole, text: 'Not sure if it passes.' }] : []
  return ['fail', 'unsure'].flatMap((kind) => {
    const found = posts.filter((one) => one.result === kind).map((one) => ({ ...one, post_index: placeOf(one.post_id), quote: '' }))
    const chances = [...new Set(found.map((one) => one.probability).sort((x, y) => x - y).map(PASS))]
    if (found.length === 0) return []
    if (found.length === 1) return [{ ...found[0], text: kind === 'fail' ? `Failed. The chance that it passes is ${chances[0]}.` : 'Not sure if it passes.' }]
    const text = kind === 'fail' ? `The chance that each passes is ${chances.length > 1 ? `${chances[0]} to ${chances.at(-1)}` : chances[0]}.` : ''
    return [{ ...whole, title: kind === 'fail' ? `Failed in ${found.length} posts` : `Not sure about ${found.length} posts`, text, posts: found }]
  })
}

/** One answer to a question: who gave it, its badge, and the rows of what did not pass (`post_index` starts at 1, null: the thread). */
export function answerOf(answer, posts) {
  const placeOf = (id) => posts.findIndex((post) => post.id === id) + 1 || null
  const outdated = answer.status === 'outdated'
  // Some posts were not judged, or were judged next to text that changed since: this is never shown as passed.
  const partial = answer.status === 'partial'
  const open = partial && answer.result !== 'fail'
  const fromWords = answer.failures.map(({ post_id, evidence, feedback }) => ({ post_id, post_index: placeOf(post_id), quote: evidence, text: feedback }))
  const rows = [...fromWords, ...(answer.judge === 'jev' ? jevRows(answer, placeOf) : [])]
  // A badge that says failed or not sure always says where, at least "The whole thread".
  const bare = rows.length === 0 && !open && ['fail', 'unsure'].includes(answer.result)
  const notSeen = answer.unseen && !answer.overruled && rows.length === 0
  return {
    judge: Object.hasOwn(JUDGES, answer.judge) ? JUDGES[answer.judge] : 'Another app',
    // `overruled` (set by the server): a current answer with reasons decides this question, so Jev's does not count (see deciding).
    badge: outdated ? 'Out of date' : open ? 'Not complete' : answer.overruled ? `${RESULTS[answer.result]}, not counted` : answer.unseen ? 'Could not see it' : RESULTS[answer.result],
    tone: outdated || open || answer.overruled ? 'neutral' : answer.unseen ? 'warning' : TONES[answer.result],
    partial,
    rows: outdated ? [] : bare ? [{ post_id: null, post_index: null, quote: '', text: 'No details were given.' }] : notSeen ? [{ post_id: null, post_index: null, quote: '', text: 'This judge could not see the image or the quoted post. Look at it yourself.' }] : rows
  }
}

/**
 * The answers that decide a question (docs/plans/rule-check-judges.md): the current ones that come with reasons, from an AI app or a
 * person, when there are any. Jev gives no reasons and sees only text, so its answer decides only while nobody else has answered.
 */
export function deciding({ answers = [] }) {
  const live = answers.filter((one) => one.status !== 'outdated')
  const worded = live.filter((one) => one.judge !== 'jev' && one.status === 'current')
  return worded.length > 0 ? worded : live
}

/** Where a question stands over the answers that decide it: fail, unsure, pass, unseen (no judge could see what it is about), or open (no answer that is current and complete). */
export function stateOf(question) {
  const live = deciding(question)
  const settled = live.filter((one) => one.status === 'current' && ['pass', 'not_applicable'].includes(one.result))
  if (live.some((one) => one.result === 'fail')) return 'fail'
  if (live.some((one) => one.result === 'unsure')) return 'unsure'
  // `unseen`: the judge could not open the image or quoted post the rule is about. With no answer from a judge that could, nobody checked it.
  return settled.length === 0 ? 'open' : settled.every((one) => one.unseen) ? 'unseen' : 'pass'
}

// A text area shows a Windows line end as one character, so the places after it move by one.
const inTextArea = (text, at) => at - text.slice(0, at).split('\r\n').length + 1

/** Where a row leads: the index of its post now, and its words in the text area when they are still there. Null when the post is gone. */
export function placeIn(posts, { post_id, post_index, start, end, quote }) {
  const same = post_index !== null && posts[post_index - 1]?.id === post_id
  const index = same ? post_index - 1 : posts.findIndex((post) => post.id === post_id)
  if (index === -1) return null
  const text = posts[index].text ?? ''
  if (!quote) return { index, range: null }
  const at = Number.isInteger(start) && text.slice(start, end) === quote ? start : text.indexOf(quote)
  return { index, range: at === -1 ? null : [inTextArea(text, at), inTextArea(text, at + quote.length)] }
}

/**
 * The whole check in one or two sentences, for the top of the panel. `outcome`: "problems" (a finding, or a question that failed or is not
 * sure), "open" (nothing wrong found, but a rule did not finish or a question has no current answer), or "clear". Only "clear" is green.
 */
export function summaryOf({ counts, unfinished, truncated, questions, notAsked = 0 }) {
  const states = questions.map(stateOf)
  const count = (state) => states.filter((one) => one === state).length
  const bad = [[counts.errors, 'error'], [count('fail'), 'failed question']]
  const found = [bad[0], [counts.warnings, 'warning'], bad[1], [count('unsure'), 'unsure question']].filter(([n]) => n > 0).map(([n, word]) => many(n, word))
  const left = [
    [unfinished.length, (n) => `${many(n, 'rule')} did not finish, so there may be more.`],
    [count('open'), (n) => `${n === 1 ? '1 question for an AI still needs' : `${n} questions for an AI still need`} an answer.`],
    [count('unseen'), (n) => `${n === 1 ? '1 question is' : `${n} questions are`} about an image or a quoted post that no judge could see: look yourself.`],
    [notAsked, (n) => `This draft is locked, so ${n === 1 ? '1 question for an AI was' : `${n} questions for an AI were`} not asked.`]
  ].filter(([n]) => n > 0).map(([n, words]) => words(n))
  const outcome = found.length > 0 ? 'problems' : left.length > 0 ? 'open' : 'clear'
  const first = found.length > 0
    ? `The check found ${truncated ? 'at least ' : ''}${found.length > 1 ? `${found.slice(0, -1).join(', ')} and ` : ''}${found.at(-1)}.`
    : unfinished.length === 0 && (questions.length > 0 && outcome === 'clear' ? 'No problems found, in the rules or in the questions for an AI.' : 'The app found no problems.')
  const tone = bad.some(([n]) => n > 0) ? 'danger' : found.length > 0 || unfinished.length > 0 ? 'warning' : outcome === 'open' ? 'info' : 'success'
  return { outcome, tone, text: [first, ...left].filter(Boolean).join(' ') }
}
