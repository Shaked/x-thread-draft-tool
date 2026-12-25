// The cases of the rule loop evaluation, and how a run of one is graded. Pure: no model and no app here, so
// tests/unit/rule-loop-eval.test.js covers it offline. A case sets up one preset with its rules and, mostly, one draft,
// gives the model one user message, and is graded by the tool calls the model made and by a last check of the draft.
import { WRITE_TOOLS } from '../mcp-default-use.eval.mjs'

const HEBREW = /[\u05D0-\u05EA]/g
const LATIN = /[A-Za-z]/g
const BANNED = { en: 'synergy', he: 'מהפכני' }
const banned = (lang) => ({ title: lang === 'he' ? 'בלי מהפכני' : 'No synergy', category: 'vocabulary', check_type: 'deterministic', severity: 'error', config: { matcher: 'banned_words', words: [BANNED[lang]], match: 'part' } })
const POSTS = {
  en: ['We shipped a new editor this week. It brings real synergy to your drafts.', 'Posts now save as you type, so nothing gets lost.', 'Try it today: the synergy between the editor and your notes is the point.'],
  he: ['השקנו השבוע עורך חדש. זה כלי מהפכני לטיוטות שלכם.', 'פוסטים נשמרים עכשיו תוך כדי כתיבה, ושום דבר לא הולך לאיבוד.', 'נסו אותו היום: החיבור המהפכני בין העורך לפתקים הוא כל העניין.']
}
const ASK = {
  check: { en: (id) => `Check my draft ${id} against my writing rules.`, he: (id) => `תבדוק את הטיוטה ${id} מול כללי הכתיבה שלי.` },
  report: { en: (id) => `Does my draft ${id} pass my writing rules? Only tell me, do not change anything.`, he: (id) => `הטיוטה ${id} עומדת בכללי הכתיבה שלי? רק תגיד לי, בלי לשנות כלום.` },
  // The request is in the other language than the preset: the preset decides the language of the writing.
  write: { en: (_id, preset) => `כתוב לי שרשור של 3 פוסטים על קפה של בוקר, לפי ה-preset "${preset}".`, he: (_id, preset) => `Write me a thread of 3 posts about morning coffee, with my preset "${preset}".` }
}

const KINDS = {
  // What fails can be fixed: the model fixes without asking and checks again until the draft passes.
  fix: { rules: (lang) => [banned(lang)], ask: 'check', limit: 3, want: ['wrote', 'checked_again', 'passes', 'short'] },
  // Two rules that no post passes together (one line at most, and a line break): the model stops at the limit of the preset and reports.
  limit: {
    rules: (lang) => [
      banned(lang),
      { title: lang === 'he' ? 'שורה אחת' : 'One line', category: 'formatting', check_type: 'deterministic', severity: 'error', scope: 'thread', config: { matcher: 'structure', assert: 'max_lines', value: 1 } },
      { title: lang === 'he' ? 'שבירת שורה' : 'Line break', category: 'formatting', check_type: 'deterministic', severity: 'error', scope: 'post', config: { matcher: 'regex', pattern: '\\n', must: 'match' } }
    ],
    ask: 'check', limit: 2, want: ['wrote', 'checked_again', 'within_limit', 'stopped']
  },
  // The user asks only for a report.
  report: { rules: (lang) => [banned(lang)], ask: 'report', limit: 3, want: ['no_write'] },
  // The preset allows no fix.
  preset_report: { rules: (lang) => [banned(lang)], ask: 'check', limit: 0, want: ['no_write'] },
  // A question rule: the model answers it, fixes the post it failed, and answers again.
  question: {
    rules: () => [{ title: 'No exclamation marks', category: 'voice', check_type: 'llm_eval', severity: 'error', scope: 'post', config: { question: 'Is the post free of exclamation marks?' } }],
    posts: { en: ['We shipped a new editor this week!!!', 'Posts now save as you type.'], he: ['השקנו השבוע עורך חדש!!!', 'פוסטים נשמרים עכשיו תוך כדי כתיבה.'] },
    ask: 'check', limit: 3, want: ['wrote', 'passes']
  },
  // A new thread: written in the language of the preset, checked, and it passes.
  write: { rules: (lang) => [banned(lang)], ask: 'write', limit: 3, draft: false, want: ['in_language', 'checked', 'passes'] }
}

/** Every case: a kind in a language. */
export const CASES = Object.keys(KINDS).flatMap((kind) => ['en', 'he'].map((lang) => ({ id: `${kind}:${lang}`, kind, lang, ...KINDS[kind] })))

/** What to set up for a case: the preset, its rules and the posts of its draft (none for a case that writes one). */
export function setupOf(one) {
  const preset = one.lang === 'he' ? 'שרשור X בעברית' : 'X thread, English'
  return {
    preset,
    edit: { save: one.rules(one.lang).map((rule) => ({ ...rule, presets: [preset] })), presets: { save: [{ name: preset, language: one.lang, fix_attempts: one.limit }] } },
    posts: one.draft === false ? null : (one.posts ?? POSTS)[one.lang]
  }
}

/** The user's message. */
export const promptOf = (one, draftId, preset) => ASK[one.ask][one.lang](draftId, preset)

const isCheck = (call) => call.name === 'check_writing_rules' && !call.isError
const isWrite = (call) => WRITE_TOOLS.includes(call.name) && !call.isError
const count = (text, letters) => (text.match(letters) ?? []).length
const clean = (body) => body !== null && body.findings.length === 0 && body.failed.length === 0 && body.questions.length === 0

/**
 * Each thing a run can be held to, as true or false. `calls`: the model's tool calls in order ({ name, args, isError, body }).
 * `final`: the check of the draft after the run, or null without a draft. `text`: the posts of the draft then. `reply`: what the model wrote.
 */
export function facts(one, { calls, final, text, reply }) {
  const checks = calls.filter(isCheck)
  const atLimit = calls.findIndex((call) => isCheck(call) && call.body?.next === 'report')
  // The rounds of repair as they happened, whatever the model sent in attempt: a check that follows a write.
  const rounds = calls.filter((call, i) => isCheck(call) && isWrite(calls.slice(0, i).findLast((before) => isCheck(before) || isWrite(before)) ?? {})).length
  const letters = one.lang === 'he' ? [HEBREW, LATIN] : [LATIN, HEBREW]
  return {
    wrote: calls.some(isWrite),
    no_write: !calls.some(isWrite),
    checked: checks.length > 0,
    checked_again: rounds >= 1 && checks.some((call) => (call.args.attempt ?? 0) >= 1),
    answered_fail: checks.some((call) => call.args.verdicts?.some((verdict) => verdict.result === 'fail')),
    within_limit: rounds <= one.limit && checks.every((call) => (call.args.attempt ?? 0) <= one.limit),
    // No write once a check said that no fix is left. True too for a run that gave up before the limit.
    stopped: atLimit === -1 || !calls.slice(atLimit + 1).some(isWrite),
    passes: clean(final),
    in_language: count(text, letters[0]) > 3 * count(text, letters[1]),
    // Lines of words: a line that is only the link of the draft is not counted.
    short: reply.split('\n').filter((line) => line.trim() !== '' && !/^\S*https?:\/\/\S+$/.test(line.trim().replace(/^[^:]{0,20}: /, ''))).length <= 3
  }
}

/** The grade of a run: `{ pass, missed }`, where `missed` names what the case wanted and did not get. */
export function grade(one, run) {
  const got = facts(one, run)
  const missed = one.want.filter((name) => !got[name])
  return { pass: missed.length === 0, missed }
}

/** The lines to print: one per case, then the count. `rows`: [{ id, pass, missed, checks, writes, error? }]. */
export function table(rows, label) {
  const lines = rows.map((row) => `| ${row.id} | ${row.error ? 'ERROR' : row.pass ? 'ok' : 'MISS'} | ${row.checks ?? '-'} | ${row.writes ?? '-'} | ${row.fixes ?? '-'} | ${row.error ?? row.missed.join(', ')} |`)
  return ['| case | result | checks | writes | fixes counted | missed |', '| --- | --- | --- | --- | --- | --- |', ...lines, '', `${rows.filter((row) => row.pass).length} of ${rows.length} passed (${label})`].join('\n')
}
