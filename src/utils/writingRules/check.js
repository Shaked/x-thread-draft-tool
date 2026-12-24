// The check of a draft against the writing rules (#1053 Task 7), in the words the editor's panel shows.

const RESULTS = { pass: 'Passed', fail: 'Failed', unsure: 'Not sure', not_applicable: 'Does not apply' }
const TONES = { pass: 'success', fail: 'danger', unsure: 'warning', not_applicable: 'neutral' }
const JUDGES = { jev: 'Jev', 'mcp:claude': 'Claude', 'mcp:chatgpt': 'ChatGPT', 'mcp:grok': 'Grok' }

// The preset each draft was last checked with, until the page is loaded again.
const chosen = new Map()
/** The preset to check this draft with: '' is none, only the general rules. */
export const presetFor = (draftId) => chosen.get(draftId) ?? ''
export const choosePreset = (draftId, preset) => chosen.set(draftId, preset)

/** The findings by post, in post order; those about the whole thread are last, with `index` null. */
export function findingsByPost(findings) {
  const indexes = [...new Set(findings.map((one) => one.post_index))]
  return indexes.map((index) => ({ index, findings: findings.filter((one) => one.post_index === index) }))
}

/** One answer to a question: who gave it, its badge, and the rows of the posts that did not pass (`post_index` starts at 1, null: the thread). */
export function answerOf(answer, posts) {
  const placeOf = (id) => posts.findIndex((post) => post.id === id) + 1 || null
  const outdated = answer.status === 'outdated'
  // Some posts were not judged, or were judged next to text that changed since: this is never shown as passed.
  const partial = answer.status === 'partial'
  const open = partial && answer.result !== 'fail'
  const fromWords = answer.failures.map(({ post_id, evidence, feedback }) => ({ post_id, post_index: placeOf(post_id), quote: evidence, text: feedback }))
  // Jev has no words, only how likely "yes" is.
  const fromPosts = (answer.judge === 'jev' ? answer.posts ?? [] : [])
    .filter(({ result }) => result === 'fail' || result === 'unsure')
    .map(({ post_id, result, probability }) => ({ post_id, post_index: placeOf(post_id), quote: '', text: result === 'fail' ? `Failed. The chance that it passes is ${Math.round(probability * 100)}%.` : 'Not sure if it passes.' }))
  return {
    judge: Object.hasOwn(JUDGES, answer.judge) ? JUDGES[answer.judge] : 'Another app',
    badge: outdated ? 'Out of date' : open ? 'Not complete' : RESULTS[answer.result],
    tone: outdated || open ? 'neutral' : TONES[answer.result],
    partial,
    rows: outdated ? [] : [...fromWords, ...fromPosts]
  }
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

/** The outcome of the app's own rules in one sentence. A rule that did not finish is never called passed. */
export function outcomeOf({ findings, counts, unfinished, truncated }) {
  const many = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`
  const found = [counts.errors > 0 && many(counts.errors, 'error'), counts.warnings > 0 && many(counts.warnings, 'warning')].filter(Boolean).join(' and ')
  const parts = [
    findings.length > 0 ? `The app found ${truncated ? 'at least ' : ''}${found}.` : unfinished.length === 0 && 'The app found no problems.',
    unfinished.length > 0 && `${many(unfinished.length, 'rule')} did not finish, so there may be more.`
  ]
  const tone = findings.length > 0 || unfinished.length > 0 ? 'warning' : 'success'
  return { tone, text: parts.filter(Boolean).join(' ') }
}
