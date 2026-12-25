// Jev, TypeSafe's yes/no decision model (#1053; docs/features/writing-rules.md). The only file that knows its API: https://docs.typesafe.ai
// Jev answers with a probability, never with words. It cannot see pictures. Text goes to TypeSafe only through judge(), which a caller
// reaches only when a person or an AI app asks for it. Never log a request, an answer or the key.
import { HttpError } from '../http.js'

const ENDPOINT = 'https://api.typesafe.ai/v1/systemone'
// Pinned: a newer model answers differently, so a change here needs scripts/judge-examples.mjs again.
const MODEL = 'jev-1.16.0'
const TIMEOUT_MS = 10_000
const YES = 0.7
const NO = 0.3
// The API takes 64k tokens for a request and 32k for its state with one question. A token is at least 2 bytes of UTF-8 in ordinary
// text, English or Hebrew, so half the bytes is a safe guess.
const MAX_TOKENS = 60_000
const MAX_TOKENS_ONE = 30_000
const MAX_REQUESTS = 10

const tokens = (value) => Math.ceil(Buffer.byteLength(JSON.stringify(value)) / 2)

export const judgeOn = () => Boolean(process.env.TYPESAFE_API_KEY)

/**
 * What Jev sees of a post. Pictures are only named, so that a question about them can tell that something is there. A quoted post comes
 * with its words when the caller could read them (`quotedText`, server/judge/quoted.js), and is only named otherwise.
 */
const statePost = (post) => ({
  text: post?.text ?? '',
  ...(post?.quotedText ? { quoted_post: post.quotedText } : {}),
  attached_but_not_shown: [...(post?.images ?? []).map(() => 'image'), ...(post?.embeddedTweet && !post.quotedText ? ['quoted post'] : []), ...(post?.quotedMedia ? ['image in the quoted post'] : [])]
})

// The description is the user's own words on what the rule wants. It can say what the question leaves out, such as that a quoted post counts.
const passes = (at, question, description) => ({
  type: 'noul',
  instructions: `${at} ${question}${description ? ` What the rule wants: ${description}` : ''}`,
  criteria: { true: 'The answer is yes: it passes.', false: 'The answer is no: it fails.' }
})
// A rule can name a case in which it does not apply. Jev has no such answer, so it gets a second question.
const doesNotApply = (at, question) => ({
  type: 'noul',
  instructions: `${at} A reviewer got this task: "${question}" Does the task say to answer not_applicable in this case?`,
  criteria: { true: 'The task names a case for not_applicable, and this is that case.', false: 'This is not a case for not_applicable.' }
})

const tooMuch = (message) => new HttpError(413, message, 'too_long_to_judge')

/** `request` with one more thing to judge: a post, or the whole thread when `index` is null. The caller looks at the size before it keeps it. */
function withItem(request, thread, name, { id, question, description, index }) {
  const wanted = index === null ? thread.map((_, i) => i) : [index]
  const at = index === null ? `Look at the whole thread: ${wanted.map(name).join(', ')}, in this order.` : `Judge only ${name(index)}. The other posts named ${name(index).replace(/\d+$/, '')} are of the same thread, in order: use them only where the question needs the thread.`
  const asked = { passes: passes(at, question, description), ...(question.includes('not_applicable') ? { skip: doesNotApply(at, question) } : {}) }
  const added = wanted.filter((i) => !request.state.has(name(i))).map((i) => [name(i), statePost(thread[i])])
  const stateSize = request.stateSize + added.reduce((sum, post) => sum + tokens(post) + 5, 0)
  const sizes = Object.values(asked).map((one) => tokens(one) + 20)
  const askedSize = request.askedSize + sizes.reduce((sum, size) => sum + size, 0)
  const fits = stateSize + askedSize <= MAX_TOKENS && stateSize + Math.max(...sizes) <= MAX_TOKENS_ONE
  return { state: new Map([...request.state, ...added]), items: [...request.items, { id, index, asked }], stateSize, askedSize, fits }
}

/** The requests that ask everything. Each holds only the posts that a question in it is about. */
function planRequests(threads, questions) {
  const empty = { state: new Map(), items: [], stateSize: 100, askedSize: 0 }
  const full = []
  let open = empty
  for (const { id, question, description, thread, posts } of questions) {
    const name = (i) => `post_${thread + 1}_${i + 1}`
    for (const index of posts ?? [null]) {
      const item = { id, question, description, index }
      let next = withItem(open, threads[thread], name, item)
      if (!next.fits) {
        if (open.items.length > 0) full.push(open)
        if (full.length >= MAX_REQUESTS) throw tooMuch('This is too much for the judge at once. Ask about fewer rules, or about one post.')
        next = withItem(empty, threads[thread], name, item)
        if (!next.fits) throw tooMuch('This is too long for the judge. Ask about one post, or let an AI app judge it.')
      }
      open = next
    }
  }
  return open.items.length > 0 ? [...full, open] : full
}

/** One request to Jev: its answers by question name, or an error. Anything but a full, well-formed answer is an error. */
async function ask({ state, items }, signal) {
  const names = items.flatMap(({ asked }, i) => Object.entries(asked).map(([part, question]) => [`${part}_${i}`, question]))
  // An address that redirects would get the key too, so a redirect is an error.
  const response = await fetch(ENDPOINT, {
    method: 'POST', redirect: 'error', signal,
    headers: { authorization: `Bearer ${process.env.TYPESAFE_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, state: Object.fromEntries(state), questions: Object.fromEntries(names) })
  })
  if (!response.ok) throw Object.assign(new Error('Jev refused the request'), { code: response.status })
  const answers = (await response.json())?.answers
  const chances = Object.fromEntries(names.map(([name]) => [name, answers?.[name]?.noul]))
  if (!Object.values(chances).every((chance) => typeof chance === 'number' && chance >= 0 && chance <= 1)) throw Object.assign(new Error('Jev sent an answer that is not complete'), { code: 'bad_answer' })
  return items.map(({ id, index }, i) => ({ id, index, ...resultOf(chances[`passes_${i}`], chances[`skip_${i}`]) }))
}

/** The result of the chance that it passes, and of the chance that the rule does not apply (undefined when that was not asked). */
function resultOf(passed, skipped = 0) {
  if (skipped >= YES) return { result: 'not_applicable', probability: null }
  const sure = skipped <= NO && (passed >= YES || passed <= NO)
  return { result: sure ? (passed >= YES ? 'pass' : 'fail') : 'unsure', probability: passed }
}

/**
 * Asks Jev. `threads` are lists of posts ({ text, images, embeddedTweet }). A question is { id, question, description?, thread, posts }: `thread` is an
 * index of threads, and `posts` the indexes of the posts to judge one by one, or null to judge the thread as a whole.
 * `count(n)` is called with the number of requests before any is sent, and may throw.
 * The answer is one { id, index, result, probability } for each post, or for the thread (index null). `probability` is the chance that
 * the answer is yes. `result` is pass, fail, not_applicable, or unsure, which is never a pass.
 */
export async function judge({ threads, questions, count }) {
  if (!judgeOn()) throw new HttpError(503, 'The judge is not set up on this server. An AI app can answer the questions.', 'judge_off')
  const requests = planRequests(threads, questions)
  if (requests.length === 0) return []
  await count(requests.length)
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    return (await Promise.all(requests.map((request) => ask(request, signal)))).flat()
  } catch (error) {
    // The name and code only: a message could quote what was sent.
    console.error('[judge] failed', error?.name, error?.code ?? '')
    throw new HttpError(502, 'The judge did not answer. Nothing was stored. Try again.', 'judge_failed')
  }
}
