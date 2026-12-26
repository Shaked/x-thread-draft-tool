#!/usr/bin/env node
// Host changelog rules; moved out of the reply-style plugin for #972.
// Checks one changelog entry (docs/changelogs/<file>.md) with the rules the plugin's `--kind=changelog` runs. No network.
//
// Usage (from the repository root): node scripts/changelog-lint.mjs <file>
// Prints `line N: rule: message` for each finding. Exits 0 when clean, 1 with findings, 2 for a missing file or a broken config.
// Settings: .claude/changelog.json (areas, jargon, humans, allowLines, maxLineLength; all five keys are required).
//
// Rules:
//   shape           a "# " title, 1 to 5 lines under it, one "Area:" line from `areas` (or one word when the list is empty),
//                   one "Link:" line that starts with https://
//   internal-label  no issue number, task id or code span outside "## Technical details"
//   changelog-news  the title and the first line name no failure (a 4xx/5xx code, failed, error, broken, crash) and no word of `jargon`
//   option-letters, unchanged, blocked, waiting-human, long-line, emoji, slop: the word and line checks of the reply rules

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const CONFIG_FILE = '.claude/changelog.json'
const KEYS = ['areas', 'jargon', 'humans', 'allowLines', 'maxLineLength']

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Reads and checks the settings file. Every key is required and no other key is allowed. Throws an Error naming the file and the key. */
export function loadChangelogConfig(file = CONFIG_FILE) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(`${file} cannot be read (${error.code || error.message})`, { cause: error })
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new Error(`${file} is not valid JSON (${error.message})`, { cause: error })
  }
  if (!isPlainObject(raw)) throw new Error(`${file} must hold a JSON object`)
  for (const key of Object.keys(raw)) {
    if (!KEYS.includes(key)) throw new Error(`"${key}" in ${file} is not a known key (use: ${KEYS.join(', ')})`)
  }
  for (const key of KEYS) {
    if (raw[key] === undefined) throw new Error(`"${key}" is missing from ${file}`)
  }
  const list = (key) => {
    if (!Array.isArray(raw[key]) || !raw[key].every((item) => typeof item === 'string')) throw new Error(`"${key}" in ${file} must be an array of strings`)
    return [...raw[key]]
  }
  const allowLines = list('allowLines')
  for (const pattern of allowLines) {
    try {
      new RegExp(pattern)
    } catch {
      throw new Error(`"allowLines" in ${file} must be regular expressions (this one does not compile: "${pattern}")`)
    }
  }
  if (!Number.isInteger(raw.maxLineLength) || raw.maxLineLength <= 0) throw new Error(`"maxLineLength" in ${file} must be a positive whole number`)
  return { areas: list('areas'), jargon: list('jargon'), humans: list('humans'), allowLines, maxLineLength: raw.maxLineLength }
}

const running = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
let loadError = null
export let CONFIG = null
try {
  CONFIG = loadChangelogConfig()
} catch (error) {
  if (!running) throw error // an importer gets the error itself; the command line reports it with exit 2
  loadError = error
}
/** The allowed `Area:` values of an entry (the list in .claude/changelog.json). */
export const AREAS = CONFIG?.areas ?? []

const LABEL = /(?<![\w#/])(#\d+|[A-Z]\d+(?:\.\d+)?)(?!\w)/g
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
const EMOJI = /\p{Extended_Pictographic}/u
const SLOP = /\b(delve[sd]?|seamless(?:ly)?|leverag(?:e|es|ed|ing)|game[- ]changer|rest assured|it'?s worth noting|i hope this helps|great question|needless to say|in conclusion)\b/i
const DETAILS_HEADING = /^## Technical details\s*$/
const FAILURE_AS_NEWS = /(?<![\p{L}\p{N}_])(?:[45]\d\d|failed|fails|errors?|broken|crash(?:es|ed)?)(?![\p{L}\p{N}_])/iu

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A jargon word as a whole-word pattern: an all-lowercase word matches in any case, one with a capital matches as written ("Preview"). */
const jargonPattern = (word) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(word)}(?![\\p{L}\\p{N}_])`, word === word.toLowerCase() ? 'iu' : 'u')

/** The rules that depend on the config, built once per lint call. An empty list matches nothing. */
function ruleSet(config) {
  const humans = config.humans.length ? config.humans.map(escapeRe).join('|') : '(?!)'
  return {
    // The name ends where no letter, digit or underscore follows, in any script (\b only knows ASCII: "José", "נועה").
    blockOnHuman: new RegExp(`^\\s+(?:on|by)\\s+(?:${humans})(?![\\p{L}\\p{N}_])`, 'iu'),
    waitingHuman: new RegExp(`\\bwaiting\\s+(?:on|for)\\s*:?\\s+(?:${humans})(?![\\p{L}\\p{N}_])`, 'iu'),
    maxLine: config.maxLineLength,
    allowLines: config.allowLines.map((pattern) => new RegExp(pattern)),
    areas: config.areas,
    changelogJargon: config.jargon.map(jargonPattern),
  }
}

/** The line as a reader sees it: no inline code, a link as its text inside marks, no bare URLs. */
function visible(line) {
  return line
    .replace(/`[^`]*`/g, '‹›')
    .replace(/\[([^\]]*)\]\([^)\s]*\)/g, '⟦$1⟧')
    .replace(/https?:\/\/\S+/g, 'link')
}

/** A line over reply-style.maxLineLength characters (a table row and a link's text count as the text). */
function checkLength(raw, n, add, rules) {
  if (/^\s*\|/.test(raw)) return
  if (raw.replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'link').length > rules.maxLine) add(n, 'long-line', `over ${rules.maxLine} characters`)
}

/** The word and line checks of one prose line. */
function checkWords(raw, line, n, add, rules) {
  const unquoted = raw.replace(/["'`]([A-Z])["'`]/g, '$1')
  if (OPTION_LETTERS.some((re) => re.test(unquoted))) add(n, 'option-letters', 'name each option by what it does, not by a letter')
  if (UNCHANGED.test(line)) add(n, 'unchanged', 'say what it is and what happens next')
  for (const m of line.matchAll(BLOCK_WORD)) {
    const before = line.slice(0, m.index)
    if (/\bcode\s+$/i.test(before) || rules.blockOnHuman.test(line.slice(m.index + m[0].length))) continue
    add(n, 'blocked', 'only a human blocks: write "Blocked on you", or "waiting for" an agent or system')
  }
  if (rules.waitingHuman.test(line)) add(n, 'waiting-human', 'a human decision goes under "Blocked on you"')
  checkLength(raw, n, add, rules)
  if (EMOJI.test(line)) add(n, 'emoji', 'no emoji')
  const slop = SLOP.exec(line)
  if (slop) add(n, 'slop', `filler phrase "${slop[1]}"`)
}

/**
 * The news of an entry is its title and its first line (the lines the app shows first). Each must say what a person can now do
 * or see: no failure as the news (an HTTP status code, "failed", "error", "broken", "crash") and no word from `jargon`.
 */
function checkChangelogNews(body, add, rules) {
  const first = body.slice(1).find(({ text }) => !/^(Area|Link|Screenshot|Use):/.test(text.trim()))
  for (const { n, text } of [body[0], first].filter(Boolean)) {
    const failure = FAILURE_AS_NEWS.exec(text)
    if (failure) add(n, 'changelog-news', `"${failure[0]}" makes the old failure the news. Say what a person can now do or see`)
    const word = rules.changelogJargon.map((re) => re.exec(text)).find(Boolean)
    if (word) add(n, 'changelog-news', `"${word[0]}" means nothing to a person. Say what a person can now do or see`)
  }
}

/** Shape of an entry: the title, 1 to 5 lines, one Area line and one Link line. `lines` are the prose lines above "## Technical details". */
function checkShape(lines, add, rules) {
  const body = lines.filter(({ text }) => text.trim())
  const first = body[0]?.text.trim() || ''
  if (!/^# \S/.test(first)) add(1, 'shape', 'start with one "# " title that says what changed for a person')
  const fields = (name) => body.filter(({ text }) => text.trim().startsWith(`${name}:`))
  checkChangelogNews(body, add, rules)
  const rest = body.slice(1).filter(({ text }) => !/^(Area|Link|Use):/.test(text.trim()))
  if (rest.length < 1 || rest.length > 5) add(1, 'shape', 'write 1 to 5 short lines under the title')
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
}

/** Returns the findings for one entry: [{ line, rule, message }], sorted by line. `config` defaults to .claude/changelog.json. */
export function lint(text, config = CONFIG) {
  const rules = ruleSet(config)
  const findings = []
  const add = (line, rule, message) => findings.push({ line, rule, message })
  const prose = []
  let fenced = false
  let details = false // the "## Technical details" part is not checked: it may hold file names and code
  text.split('\n').forEach((raw, i) => {
    const n = i + 1
    if (DETAILS_HEADING.test(raw)) details = true
    if (details) return
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced
      return
    }
    if (fenced) return
    prose.push({ text: raw, n })
    // A line the config allows (allowLines, such as a required PR body line) skips the label and word checks on its visible text.
    const line = rules.allowLines.some((re) => re.test(raw)) ? '' : visible(raw)
    if (LABEL.test(line) || /`/.test(raw)) add(n, 'internal-label', 'plain words only: no issue numbers, task ids or code')
    LABEL.lastIndex = 0
    checkWords(raw, line, n, add, rules)
  })
  checkShape(prose, add, rules)
  return findings.sort((a, b) => a.line - b.line)
}

/** The command line. Returns the exit code: 0 clean, 1 with findings, 2 for a missing file or a broken config. */
export function main(argv = process.argv.slice(2)) {
  if (loadError) {
    console.error(loadError.message)
    return 2
  }
  const [file] = argv
  if (!file) {
    console.error('usage: node scripts/changelog-lint.mjs <file>')
    return 2
  }
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    console.error(`${file} cannot be read (${error.code || error.message})`)
    return 2
  }
  const findings = lint(text, CONFIG)
  for (const f of findings) console.log(`line ${f.line}: ${f.rule}: ${f.message}`)
  console.log(findings.length ? `changelog-lint: ${findings.length} finding(s)` : 'changelog-lint: OK')
  return findings.length ? 1 : 0
}

if (running) process.exitCode = main()
