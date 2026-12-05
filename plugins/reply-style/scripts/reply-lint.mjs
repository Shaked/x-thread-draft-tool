#!/usr/bin/env node
// Reply lint: checks one reply to the owner (a chat reply, a HANDOFF, an owner question) against the hard
// rules of the reply-style skill (skills/reply-style/SKILL.md in this plugin). No network.
//
// Usage: node scripts/reply-lint.mjs [--template] [--kind=changelog|telegram] [--app=<name>] [--config <file>] <file>
//        (or the text on stdin). Exits 1 when anything is found, 2 when the config file is broken.
// Each finding prints `line N: rule: message`.
//
// Rules:
//   bare-label      the first mention of a label (#12, Q1, T7) has no 3 to 6 words saying what it is (words of any script count)
//   option-letters  options named by letters only (A, B or C; **A:**; reply "A"; (a) and (b))
//   unchanged       "unchanged" or "still open": say what it is and what happens next
//   blocked         "blocked" not followed by "on" or "by" a human (reply-style.humans): only a human blocks
//   waiting-human   "waiting on you": a human is "Blocked on you", not "waiting for"
//   long-line       a line over reply-style.maxLineLength characters (a link counts as its text)
//   emoji, slop     any emoji; a filler phrase from SLOP
//   headings        a templated reply misses a fixed heading, or has them out of order
//   loose-label     a bold or plain "Done:", "Blocked on you:" ... line used instead of its "## " heading
//   empty-details   a "## Details" heading with nothing under it: leave the heading out
//   tldr, steps     TL;DR is 2 to 3 lines and says if the owner must act; the step count matches
//   jargon          a term in reply-style.jargon (process words such as "sha" or "PASS"), with the plain words to write instead
//   no-default      a "Blocked on you" question that does not say what happens if nobody answers
//   session-link    a "Waiting for" item that names a session (the word or a session id) has no session link
//   evidence        the Done section says "checked" or "not checked"
//   --kind=changelog: a "# " title, then 1 to 5 lines; no label and no code span anywhere (shape, internal-label);
//                     the Area line is one of reply-style.changelogAreas, or one word when that list is empty.
//                     changelog-news: the title and the first line name no failure (a 4xx/5xx code, failed, error, broken, crash)
//                     and no word of reply-style.changelogJargon.
//   --kind=telegram:  line 1 is the emoji, the app name in bold, " · " and the headline; at most 5 lines (shape).
//                     `--app=<name>` also requires that exact name.
//   --kind=question:  a question for the owner asked with the question tool: its question lines, then one
//                     `Option "<label>": <description>` line per option. Word rules on all of it, plus question-start (two
//                     lines of 4 or more words, the first not a label), option-effect (each option says what happens: 4 or
//                     more words and a verb of effect), long-question (question over 400 characters, option over 200), and
//                     no-default (the question says what happens if nobody answers), question-mark (the first sentence is a
//                     question, ending with "?"), fill-in-label (no form label such as "Item:", "Context:" or "Your answer is
//                     needed" at a line start) and question-link (no issue or pull request number or link in the question or an option).
//                     The hooks build this text.
// Fenced code blocks and `inline code` are not checked. A line matching reply-style.allowLines is not checked.
//
// Settings: the pure lint takes its config as the third argument (from loadConfig in config.mjs); only main reads a file.

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { ConfigError, DEFAULT_CONFIG, loadConfig } from './config.mjs'

export { DEFAULT_CONFIG }

export const HEADINGS = ['TL;DR', 'What you need to do', 'Waiting for', 'Blocked on you', 'Done']
/** Every rule name the lint reports. A test fails when one has no failing fixture or is missing from the skill's "Before you send" list. */
export const RULES = [
  'bare-label', 'option-letters', 'unchanged', 'blocked', 'waiting-human', 'long-line', 'emoji', 'slop', 'headings', 'loose-label',
  'empty-details', 'tldr', 'steps', 'session-link', 'evidence', 'internal-label', 'shape', 'app-name', 'empty-section',
  'changelog-news', 'jargon', 'no-default', 'question-start', 'option-effect', 'long-question', 'follow-up-issue',
  'fill-in-label', 'question-mark', 'question-link'
]

// A session link has the shape the commit attribution uses: https://claude.ai/code/session_<id>. Opening it is not checked.
const SESSION_LINK = /\]\(https:\/\/claude\.ai\/code\/session_[\w-]+[^)\s]*\)/
const SESSION_WORD = /\bsessions?\b|\bsession_\w+/i
const LABEL = /(?<![\w#/])(#\d+|[A-Z]\d+(?:\.\d+)?)(?!\w)/g
const IS_LABEL = /^(#\d+|[A-Z]\d+(?:\.\d+)?)$/
// Checked on the raw line with quotes and backticks around one capital letter removed.
const OPTION_LETTERS = [
  /(?<![\w/])[A-Z](?:\s*(?:\/|,|\bor\b|\band\b)\s*[A-Z])+(?![\w/])/, // A, B or C; A/B/C; "A" or "B"
  /\b[Oo]ption [A-Z]\b/,
  /\*\*[A-Z](?:\s*\([^)]*\))?\s*:?\*\*/, // **A (recommended):** and **B:**
  /\b(?:[Rr]eply|[Aa]nswer|[Tt]ype|[Pp]ick|[Cc]hoose)\s+[A-Z](?![\w'])/, // reply "A"
  /(?:^|\s)\([a-h]\)\s/ // (a) Allow zoom
]
const UNCHANGED = /\b(unchanged|still open)\b/i
const BLOCK_WORD = /\bblock(?:ed|ing|er|ers|s)?\b/gi
// A fixed heading (or a common stand-in such as "Not done") written as a label line instead of a "## " heading.
const LOOSE_LABEL = /^\s*(?:(?:[-*+>]|\d+\.)\s+)*(?:\*\*|__|\*|_)?(?:TL;DR|What you need to do|Waiting for|Blocked on you|Blocked|Not done|Done|Details)(?:\s*:(?:\*\*|__|\*|_)?|(?:\*\*|__|\*|_)\s*:?)(?:\s|$)/i
const EMOJI = /\p{Extended_Pictographic}/u
/** A section line that only says there is nothing: "Nothing needed.", "None", "Waiting for: nothing". Telegram messages never have one. */
export const EMPTY_SECTION = /^(?:[^:]{0,40}:\s*)?(?:nothing(?: needed)?(?: from you)?|none|n\/a)\.?$/i
// A follow-up that stays text: "Small follow-ups ... none started" with no issue link. Every follow-up becomes an issue, so the
// dispatcher's picker can read it. A link is an issue number or an issues address.
const FOLLOW_UP = /\bfollow-?ups?\b.*\bnone started\b|\bnone started\b.*\bfollow-?ups?\b/i
const ISSUE_LINK = /#\d+|\/issues\/\d+/
const SLOP = /\b(delve[sd]?|seamless(?:ly)?|leverag(?:e|es|ed|ing)|game[- ]changer|rest assured|it'?s worth noting|i hope this helps|great question|needless to say|in conclusion)\b/i
const ACT = /\b(Nothing needed from you|You need to do (\d+|one|two|three|four|five) things?)\b/i
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5 }
const DETAILS_HEADING = /^## Technical details\s*$/

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The rules that depend on the config, built once per lint call. An empty list matches nothing. */
function ruleSet(config) {
  const rs = config.replyStyle
  const humans = rs.humans.length ? rs.humans.map(escapeRe).join('|') : '(?!)'
  return {
    // The name ends where no letter, digit or underscore follows, in any script (\b only knows ASCII: "José", "נועה").
    blockOnHuman: new RegExp(`^\\s+(?:on|by)\\s+(?:${humans})(?![\\p{L}\\p{N}_])`, 'iu'),
    waitingHuman: new RegExp(`\\bwaiting\\s+(?:on|for)\\s*:?\\s+(?:${humans})(?![\\p{L}\\p{N}_])`, 'iu'),
    maxLine: rs.maxLineLength,
    allowLines: rs.allowLines.map((pattern) => new RegExp(pattern)),
    areas: rs.changelogAreas,
    // Exact case and whole words: "PASS" is flagged, "pass" is not.
    jargon: rs.jargon.map(({ term, plain }) => ({ re: new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(term)}(?![\\p{L}\\p{N}_])`, 'u'), term, plain })),
    // The changelog news check (rule changelog-news) uses this list: its words are whole words, any case when lowercase.
    changelogJargon: rs.changelogJargon.map(jargonPattern),
  }
}

/** A jargon entry as a whole-word pattern: an all-lowercase entry matches in any case, one with a capital matches as written ("Preview"). */
const jargonPattern = (word) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(word)}(?![\\p{L}\\p{N}_])`, word === word.toLowerCase() ? 'iu' : 'u')
const FAILURE_AS_NEWS = /(?<![\p{L}\p{N}_])(?:[45]\d\d|failed|fails|errors?|broken|crash(?:es|ed)?)(?![\p{L}\p{N}_])/iu

/** Word count of a description, labels and punctuation left out. A word is letters or digits of any script (Hebrew, Arabic, CJK). */
function words(text) {
  return text.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{M}\p{N}_#]+|[^\p{L}\p{M}\p{N}_]+$/gu, '')).filter((w) => w && !IS_LABEL.test(w)).length
}
const enough = (text) => { const n = words(text); return n >= 3 && n <= 6 }

/** True when the label at [start, end) of a visible line has 3 to 6 words saying what it is. */
function described(line, start, end) {
  const open = line.lastIndexOf('⟦', start)
  if (open !== -1 && line.lastIndexOf('⟧', start) < open) {
    const close = line.indexOf('⟧', end)
    if (enough(line.slice(open + 1, close))) return true
    end = close + 1
  }
  const paren = /^\s*\(([^)]*)\)/.exec(line.slice(end))
  return Boolean(paren && enough(paren[1]))
}

/** The line as a reader sees it: no inline code, a link as its text inside marks, no bare URLs. */
function visible(line) {
  return line
    .replace(/`[^`]*`/g, '‹›')
    .replace(/\[([^\]]*)\]\([^)\s]*\)/g, '⟦$1⟧')
    .replace(/https?:\/\/\S+/g, 'link')
}

/** Returns the `##` sections: { name, line, body: [text lines, `###` lines included] } in reply order. */
function sections(lines) {
  const found = []
  lines.forEach(({ text, n }) => {
    const h = /^##\s+(.*?)\s*$/.exec(text)
    if (h) found.push({ name: h[1], line: n, body: [], nums: [] })
    else if (found.length && text.trim()) { found[found.length - 1].body.push(text); found[found.length - 1].nums.push(n) }
  })
  return found
}

/** A "## Details" heading with nothing under it (no text and no fenced block) is left out. */
function checkDetails(all, fencedLines, add) {
  const details = all.find((s) => s.name.toLowerCase() === 'details')
  if (!details || details.body.length) return
  const next = all.find((s) => s.line > details.line)?.line ?? Infinity
  if (!fencedLines.some((n) => n > details.line && n < next)) add(details.line, 'empty-details', 'leave out the "Details" heading when it is empty')
}

/** Each "Waiting for" item (a "- " line and its continuation lines) that names a session carries a session link. */
function checkWaitingSessions(waiting, add) {
  if (!waiting) return
  const items = [] // a top-level "- " line starts an item; indented lines and sub-bullets belong to it
  waiting.body.forEach((t, k) => {
    if (/^[-*+]\s/.test(t) || !items.length) items.push({ line: waiting.nums[k], lines: [] })
    items[items.length - 1].lines.push(t)
  })
  for (const item of items) {
    const raw = item.lines.join(' ')
    // A link's text (an issue or PR title) can hold the word "session"; only words outside links name a session.
    // A link whose text says "session" or a session id stays, so a link to the wrong place is still found.
    const forWord = raw.replace(/\[([^\]]*)\]\([^)\s]*\)/g, (link, text) => (/^`?(?:sessions?|session_[\w-]+)`?$/i.test(text.trim()) ? link : ''))
    if (SESSION_WORD.test(forWord) && !SESSION_LINK.test(raw)) {
      add(item.line, 'session-link', `"${item.lines[0].trim().slice(0, 50)}" names a session: add its session link next to the task link, [session](https://claude.ai/code/session_<id>)`)
    }
  }
}

/** A question to the owner (a "?" line, or an "Options" or "What is decided" part) says what happens if nobody answers. */
function checkQuestion(section, add) {
  if (!section?.body.length) return
  // The grouped layout labels each part as a "###" heading or as a bold label: "**What is decided:**", "**Options:**".
  const asks = section.body.some((t) => /\?\s*$/.test(t) || /^(?:###\s+|\*\*)(?:What is decided|Options)\b/i.test(t))
  if (asks && !/\bif (?:nobody|no one|you (?:do not|don'?t)) answers?\b/i.test(section.body.join(' '))) {
    add(section.line, 'no-default', 'say what happens if nobody answers: "If nobody answers: ..."')
  }
}

function checkTemplate(lines, force, add, fencedLines = []) {
  const all = sections(lines)
  const find = (name) => all.findIndex((s) => s.name.toLowerCase() === name.toLowerCase())
  const at = HEADINGS.map(find)
  if (!force && at.every((i) => i === -1)) return
  let last = -1
  HEADINGS.forEach((name, k) => {
    if (at[k] === -1) add(1, 'headings', `missing the heading "${name}"`)
    else if (at[k] < last) add(all[at[k]].line, 'headings', `"${name}" is out of order`)
    else last = at[k]
  })
  const tldr = all[at[0]]
  if (tldr) {
    const act = ACT.exec(tldr.body.join(' '))
    if (tldr.body.length < 2 || tldr.body.length > 3) add(tldr.line, 'tldr', 'TL;DR must be 2 to 3 lines')
    if (!act) add(tldr.line, 'tldr', 'TL;DR must say "Nothing needed from you" or "You need to do N things"')
    const actions = all[at[1]]
    if (act && actions) {
      const steps = actions.body.filter((t) => /^ ?\d+\.\s/.test(t)).length
      const want = act[2] ? Number(act[2]) || NUMBERS[act[2].toLowerCase()] : 0
      if (want === 0 && !/^nothing\b/i.test(actions.body[0] || '')) add(actions.line, 'steps', 'write "Nothing" when nothing is needed')
      if (want > 0 && steps !== want) add(actions.line, 'steps', `TL;DR says ${want}, the list has ${steps} numbered steps`)
    }
  }
  checkDetails(all, fencedLines, add)
  checkWaitingSessions(all[at[2]], add)
  checkQuestion(all[at[3]], add)
  const done = all[at[4]]
  if (done && !/\bchecked\b/i.test(done.body.join(' '))) add(done.line, 'evidence', 'say "checked" or "not checked"')
}

/** A line over reply-style.maxLineLength characters (a table row and a link's text count as the text). */
function checkLength(raw, n, add, rules) {
  if (/^\s*\|/.test(raw)) return
  if (raw.replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'link').length > rules.maxLine) add(n, 'long-line', `over ${rules.maxLine} characters`)
}

/** A process word from reply-style.jargon, with the plain words to write instead (one finding per word). */
function checkJargon(line, n, add, rules) {
  for (const j of rules.jargon) if (j.re.test(line)) add(n, 'jargon', `"${j.term}" is process jargon: write "${j.plain}"`)
}

/** The word and line checks every kind gets. */
function checkWords(raw, line, n, add, rules, kind = 'reply', headlineAt = 1) {
  const unquoted = raw.replace(/["'`]([A-Z])["'`]/g, '$1')
  if (OPTION_LETTERS.some((re) => re.test(unquoted))) add(n, 'option-letters', 'name each option by what it does, not by a letter')
  if (UNCHANGED.test(line)) add(n, 'unchanged', 'say what it is and what happens next')
  for (const m of line.matchAll(BLOCK_WORD)) {
    const before = line.slice(0, m.index)
    if (/\bcode\s+$/i.test(before) || rules.blockOnHuman.test(line.slice(m.index + m[0].length))) continue
    add(n, 'blocked', 'only a human blocks: write "Blocked on you", or "waiting for" an agent or system')
  }
  if (rules.waitingHuman.test(line)) add(n, 'waiting-human', 'a human decision goes under "Blocked on you"')
  if (kind !== 'changelog') checkJargon(line, n, add, rules)
  checkLength(raw, n, add, rules)
  // A Telegram headline (line 1) starts with one emoji; every other line and kind has none.
  const headlineEmoji = kind === 'telegram' && n === headlineAt && /^\p{Extended_Pictographic}\uFE0F? \S/u.test(line) && !EMOJI.test(line.replace(/^\p{Extended_Pictographic}\uFE0F?/u, ''))
  if (EMOJI.test(line) && !headlineEmoji) add(n, 'emoji', kind === 'telegram' ? 'one emoji, at the start of the headline only' : 'no emoji')
  if (kind === 'telegram' && EMPTY_SECTION.test(line.trim())) add(n, 'empty-section', 'leave out a section with nothing to say')
  const slop = SLOP.exec(line)
  if (slop) add(n, 'slop', `filler phrase "${slop[1]}"`)
  checkFollowUp(line, n, add, kind)
}

/** A follow-up that stays text (rule follow-up-issue): "follow-up" and "none started" with no issue link. */
function checkFollowUp(line, n, add, kind) {
  if (kind === 'reply' && FOLLOW_UP.test(line) && !ISSUE_LINK.test(line)) add(n, 'follow-up-issue', 'file the follow-up as an issue and link it: "[#n title](link)"')
}

/** Line 1 of a Telegram message: the emoji, the app name in bold, " · " and the headline. */
function checkIdentity(first, add, app) {
  const identity = first.match(/^(?:\p{Extended_Pictographic}\uFE0F? )?\*\*([^*]+)\*\* · \S/u)
  if (!identity) add(1, 'app-name', 'line 1 is the emoji, the app name in bold, " · " and the headline')
  else if (!/^\p{Extended_Pictographic}/u.test(first)) add(1, 'shape', 'the headline starts with its emoji')
  else if (app && identity[1] !== app) add(1, 'app-name', `the app name in bold must be "${app}"`)
}

/**
 * The news of a changelog entry is its title and its first line (the lines the app shows first). Each must say what a person can now do
 * or see: no failure as the news (an HTTP status code, "failed", "error", "broken", "crash") and no word from reply-style.changelogJargon.
 */
function checkChangelogNews(body, add, rules) {
  const first = body.slice(1).find(({ text }) => !/^(Area|Link|Screenshot):/.test(text.trim()))
  for (const { n, text } of [body[0], first].filter(Boolean)) {
    const failure = FAILURE_AS_NEWS.exec(text)
    if (failure) add(n, 'changelog-news', `"${failure[0]}" makes the old failure the news. Say what a person can now do or see`)
    const word = rules.changelogJargon.map((re) => re.exec(text)).find(Boolean)
    if (word) add(n, 'changelog-news', `"${word[0]}" means nothing to a person. Say what a person can now do or see`)
  }
}

// A question asked with the question tool (kind question): `Option "<label>": <description>` lines, the rest is the question.
const OPTION_LINE = /^Option "(.+?)":\s*(.*)$/
// A cost or effect: the option says what happens when it is picked (a verb of effect, or "later", "nothing", "unmerged").
const EFFECT = /\b(adds?|removes?|merges?|keeps?|stays?|stops?|sends?|costs?|takes?|waits?|runs?|deletes?|changes?|shows?|hides?|skips?|leaves?|moves?|ships?|opens?|closes?|blocks?|fixes?|tests?|checks?|reviews?|later|now|nothing|unmerged|follow-up|free)\b/i
const QUESTION_LIMIT = 400
const OPTION_LIMIT = 200
const NO_DEFAULT = /\bif (?:nobody|no one|you (?:do not|don['’]?t)) answers?\b/i
const LEADING_LABEL = /^(?:#\d+|PR \d+|[A-Z]\d+)(?!\w)/
// A form label at a line start: one to five words, then a colon and a space ("Item:", "Context:", "What is wrong for you:"),
// or the form line "Your answer is needed" (with or without a colon). A plain question such as "What is wrong with X?" is not a label.
// A label line fails even when it ends in "?" ("Question: should we drop it?"). Not a label: a line that starts with the
// default phrase ("If nobody answers: ...", "If you don't answer, ..."), which no-default asks for. The phrase must open the line.
const FILL_IN = /^[\p{L}][\p{L}'’-]*(?: [\p{L}'’-]+){0,4}:(?=\s|$)/u
const ANSWER_NEEDED = /^your answer is needed\b/i
const DEFAULT_LINE = /^if (?:nobody|no one|you (?:do not|don['’]?t)) answers?\b/i
// A question ends in "?", or in "?" and a closing quote or bracket (Should the label say "Save?").
const QUESTION_END = /\?["'’”)\]]*$/
// An issue or pull request number, or a link to one: the link goes in the chat line before the question, not in it.
const ITEM_REF = /#\d+|\bPRs?\s*\d+|https?:\/\/|\/(?:issues|pull)\/\d+/i

/** One question line: a form label (a line that does not start with the default phrase), or an issue number or link. */
function checkAskedLine(text, n, add) {
  if ((FILL_IN.test(text) || ANSWER_NEEDED.test(text)) && !DEFAULT_LINE.test(text)) {
    add(n, 'fill-in-label', 'write the question as sentences, not a form: no line that starts with a label and a colon ("Item:", "Context:", "What is wrong for you:")')
  }
  if (ITEM_REF.test(text)) add(n, 'question-link', 'no issue or PR number or link in the question: put the link in the chat line before it')
}

/** A question for the owner (kind question): its first two lines say what the item is and what is wrong, and what happens if nobody answers. */
function checkAskedQuestion(prose, add) {
  const lines = prose.map(({ text, n }) => ({ text: text.trim(), n })).filter(({ text }) => text)
  const options = lines
    .filter(({ text }) => OPTION_LINE.test(text))
    .map(({ text, n }) => ({ label: OPTION_LINE.exec(text)[1], description: OPTION_LINE.exec(text)[2], text, n }))
  const asked = lines.filter(({ text }) => !OPTION_LINE.test(text))
  const first = asked[0] ?? { text: '', n: 1 }
  if (asked.length < 2) add(first.n, 'question-start', 'write the question in 2 lines: what the item is, then what is wrong for the owner')
  else if (LEADING_LABEL.test(first.text)) add(first.n, 'question-start', 'do not open with a label: say what the item is first')
  else if (words(first.text) < 4 || words(asked[1].text) < 4) add(first.n, 'question-start', 'each of the first two lines needs 4 or more words')
  if (asked.map(({ text }) => visible(text)).join(' ').length > QUESTION_LIMIT) {
    add(first.n, 'long-question', `the question is over ${QUESTION_LIMIT} characters: cut it to what he needs to decide`)
  }
  if (!NO_DEFAULT.test(asked.map(({ text }) => text).join(' '))) add(first.n, 'no-default', 'say what happens if nobody answers: "If nobody answers: ..."')
  if (asked.length && !QUESTION_END.test(first.text.split(/(?<=[.!]|\?["'’”)\]]*)\s+/)[0])) {
    add(first.n, 'question-mark', 'the first sentence is the question: write it as a question, ending with "?"')
  }
  for (const { text, n } of asked) checkAskedLine(text, n, add)
  if (!options.length) add(first.n, 'option-effect', 'list the options, one Option "label": description line each')
  for (const o of options) {
    if (ITEM_REF.test(o.text)) add(o.n, 'question-link', `option "${o.label}" has an issue or PR number or a link: put the link in the chat line before the question`)
    if (o.description.length > OPTION_LIMIT) add(o.n, 'long-question', `option "${o.label}" is over ${OPTION_LIMIT} characters`)
    if (words(o.description) < 4 || !EFFECT.test(o.description)) add(o.n, 'option-effect', `"${o.label}" needs its cost or effect in words: what happens if he picks it`)
  }
}

/** Shape of a changelog entry or a Telegram message (the two kinds that are not replies). */
function checkShape(lines, kind, add, app, rules) {
  const body = lines.filter(({ text }) => text.trim())
  const first = body[0]?.text.trim() || ''
  if (kind === 'changelog') {
    if (!/^# \S/.test(first)) add(1, 'shape', 'start with one "# " title that says what changed for a person')
    const fields = (name) => body.filter(({ text }) => text.trim().startsWith(`${name}:`))
    checkChangelogNews(body, add, rules)
    const text = body.slice(1).filter(({ text }) => !/^(Area|Link):/.test(text.trim()))
    if (text.length < 1 || text.length > 5) add(1, 'shape', 'write 1 to 5 short lines under the title')
    const area = fields('Area')
    if (area.length !== 1) {
      add(area[1]?.n ?? 1, 'shape', 'write one "Area:" line')
    } else {
      const value = area[0].text.trim().slice('Area:'.length).trim()
      const ok = rules.areas.length ? rules.areas.includes(value) : /^\S+$/.test(value)
      if (!ok) add(area[0].n, 'shape', rules.areas.length ? `Area must be one of: ${rules.areas.join(', ')}` : 'Area must be one word')
    }
    const link = fields('Link')
    if (link.length !== 1) add(link[1]?.n ?? 1, 'shape', 'write one "Link:" line with the pull request address')
    else if (!/^Link: https:\/\/\S+$/.test(link[0].text.trim())) add(link[0].n, 'shape', 'Link must start with https://')
  } else {
    checkIdentity(first, add, app)
    if (body.length > 5) add(1, 'shape', 'a Telegram message has at most 5 lines')
  }
}

/** Returns findings for one reply: [{ line, rule, message }]. `kind` is reply, changelog or telegram. */
export function lint(text, { template = false, kind = 'reply', app = '' } = {}, config = DEFAULT_CONFIG) {
  const rules = ruleSet(config)
  const findings = []
  const add = (line, rule, message) => findings.push({ line, rule, message })
  const seen = new Set()
  let headlineAt = 0 // the first non-blank prose line: the Telegram headline
  const prose = []
  let fenced = false
  const fencedLines = [] // fenced content still counts as content when a section is checked for being empty
  let details = false // a changelog's "## Technical details" part is not checked (it may hold code and labels)
  text.split('\n').forEach((raw, i) => {
    const n = i + 1
    if (kind === 'changelog' && DETAILS_HEADING.test(raw)) details = true
    if (details) return
    if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; fencedLines.push(n); return }
    if (fenced) { fencedLines.push(n); return }
    prose.push({ text: raw, n })
    if (!headlineAt && raw.trim()) headlineAt = n
    // A line the config allows (reply-style.allowLines, such as a required PR body line) skips the label and word
    // checks on its visible text; the checks on the raw line (option letters, length, emoji, filler) still run.
    const line = rules.allowLines.some((re) => re.test(raw)) ? '' : visible(raw)
    if (kind === 'changelog' && (LABEL.test(line) || /`/.test(raw))) add(n, 'internal-label', 'plain words only: no issue numbers, task ids or code')
    LABEL.lastIndex = 0
    for (const m of line.matchAll(LABEL)) {
      if (seen.has(m[1]) || kind === 'changelog') continue
      seen.add(m[1])
      if (!described(line, m.index, m.index + m[0].length)) add(n, 'bare-label', `${m[1]}: add a link and 3 to 6 words saying what it is`)
    }
    if (kind === 'reply' && LOOSE_LABEL.test(raw)) add(n, 'loose-label', 'use the "## " heading from the template (for "Not done" or "Blocked", write a sentence under Done or Blocked on you)')
    checkWords(raw, line, n, add, rules, kind, headlineAt)
  })
  if (kind === 'reply') checkTemplate(prose, template || findings.some((f) => f.rule === 'loose-label'), add, fencedLines)
  else if (kind === 'question') checkAskedQuestion(prose, add)
  else checkShape(prose, kind, add, app, rules)
  return findings.sort((a, b) => a.line - b.line)
}

/** The command line. Returns the exit code (0 when clean, 1 with findings, 2 with a broken config). */
export function main(argv = process.argv.slice(2)) {
  const template = argv.includes('--template')
  const kind = argv.find((a) => a.startsWith('--kind='))?.slice(7) || 'reply'
  if (!['reply', 'changelog', 'telegram', 'question'].includes(kind)) throw new Error(`unknown --kind=${kind}`)
  const app = argv.find((a) => a.startsWith('--app='))?.slice(6) || ''
  const configAt = argv.indexOf('--config')
  const configFile = configAt === -1 ? undefined : argv[configAt + 1]
  if (configAt !== -1 && !configFile) {
    console.error('--config needs a file path')
    process.exitCode = 2
    return 2
  }
  const file = argv.find((a, i) => !a.startsWith('--') && (configAt === -1 || i !== configAt + 1))
  let config
  try {
    config = loadConfig({ file: configFile })
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    console.error(error.message)
    process.exitCode = 2
    return 2
  }
  const text = readFileSync(file ?? 0, 'utf8')
  const findings = lint(text, { template, kind, app }, config)
  for (const f of findings) console.log(`line ${f.line}: ${f.rule}: ${f.message}`)
  console.log(findings.length ? `reply-lint: ${findings.length} finding(s)` : 'reply-lint: OK')
  if (findings.length) {
    process.exitCode = 1
    return 1
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
