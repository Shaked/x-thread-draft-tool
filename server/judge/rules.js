// Writing rules as questions for Jev (#1053): what to ask, and what many answers come to. No database, so scripts/judge-examples.mjs uses it too.
import { runRules } from '../../src/utils/writingRules/engine.js'
import { judge } from './jev.js'

/** One result for many: a failure anywhere fails, and a doubt anywhere is a doubt. */
export const overall = (results) => ['fail', 'unsure', 'pass'].find((one) => results.includes(one)) ?? 'not_applicable'

/** What judge() needs to know of a question of runRules about `draft`, which is threads[thread]. `description`: the rule's, when it has one. */
export const jevQuestion = ({ rule_id: id, question, post_ids: postIds }, draft, thread = 0, description = '') => ({
  id, question, description, thread, posts: postIds && postIds.map((postId) => draft.posts.findIndex((post) => post?.id === postId)).filter((i) => i >= 0)
})

/** What Jev says about each example of the question rules, by rule id. An example without the post that the rule is about gets no answer. */
export async function judgeExamples(rules, count) {
  const threads = []
  const asked = []
  for (const rule of rules) {
    for (const [i, { posts }] of rule.examples.entries()) {
      const draft = { posts: posts.map((text, at) => ({ id: String(at + 1), text })) }
      const [question] = runRules([{ ...rule, enabled: true }], draft).questions
      if (question) asked.push({ ...jevQuestion(question, draft, threads.push(draft.posts) - 1, rule.description), id: `${rule.id} ${i}` })
    }
  }
  const answers = await judge({ threads, questions: asked, count })
  const resultsOf = (id) => answers.filter((one) => one.id === id).map((one) => one.result)
  return new Map(rules.map((rule) => [rule.id, rule.examples.map((_, i) => {
    const results = resultsOf(`${rule.id} ${i}`)
    return results.length > 0 ? overall(results) : null
  })]))
}
