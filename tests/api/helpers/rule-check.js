// Shared setup of the writing-rules check tests (#1053): tests/api/rule-check.test.js and rule-check-race-and-examples.test.js.
// One file became two so each stays well below the per-file time budget. The test files keep the vi.mock calls (they are hoisted per file).
import { beforeEach } from 'vitest'
import { defaultRules } from '../../../src/utils/writingRules/defaults.js'
import { call, carol, db, useLockDraftSetup } from './lock-draft.js'

export const TEXT = 'This is a game changer 👩‍💻 for us'
export const HEBREW = 'שלום עולם, זה טקסט בעברית'
export const POSTS = () => [
  { id: 'p1', text: TEXT, images: [], embeddedTweet: null },
  { id: 'p2', text: HEBREW, images: [], embeddedTweet: null }
]
export const QUESTIONS = defaultRules().filter((rule) => rule.check_type === 'llm_eval').map((rule) => rule.id)

// Live binding: the hook below sets it, the tests read it.
export let draft

export const setFlag = (name, audience, value) =>
  db.pg.query('insert into feature_flags (name, audience, value) values ($1, $2, $3) on conflict (name) do update set audience = excluded.audience, value = excluded.value', [name, audience, value])

/** Registers the lock-draft hooks and one draft of carol with the rules on. Call it once at the top of the file. */
export function useRuleCheckSetup() {
  useLockDraftSetup()

  beforeEach(async () => {
    await setFlag('writing_rules', 'all', 'on')
    draft = await db.insertDraft(carol.id, { title: 'Check', posts: POSTS() })
  })
}

export const send = async (path, options) => {
  const res = await call(path, options)
  return { status: res.status, ...(await res.json()) }
}
export const judge = (verdicts, { id = draft.id, version = 1, ...options } = {}) => send(`/drafts/${id}/rule-check/verdicts`, { method: 'POST', body: { version, verdicts }, ...options })
export const change = (body) => send('/writing-rules', { method: 'PATCH', body })
export const make = async (rule) => (await change({ save: [{ title: 'Mine', category: 'voice', check_type: 'llm_eval', config: { question: 'Is it short?' }, ...rule }] })).saved[0]
export const rows = async () => (await db.pg.query('select * from draft_rule_verdicts order by rule_ref, judge')).rows

export const pass = (id, version = 1) => ({ rule_id: id, rule_version: version, result: 'pass' })
export const fail = (id, failure = {}, version = 1) => ({ rule_id: id, rule_version: version, result: 'fail', failures: [{ post_id: 'p1', evidence: 'game changer', feedback: 'Say what it does.', ...failure }] })
