#!/usr/bin/env node
// Stop hook: a reply whose chat text restates the question it asked with the question tool in the same turn
// is sent back once ("no repeat"): the question is already on the owner's screen. Claude Code passes JSON on stdin with
// `last_assistant_message`, `stop_hook_active` and `transcript_path`. Exit 0 always. A block is printed as
// {"decision":"block","reason":...} on stdout. Fail-open: no marker file, an unreadable transcript, bad input or any error ends the turn.
// Exempt: a one-line reply, and a last line that is `PUSHED <sha> PR <n>` or `BLOCKED <reason>`.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { optedIn } from './owner-marker.mjs'

const SHINGLE = 8 // words in a row that count as a restated question
const EXEMPT_LAST_LINE = /^(?:PUSHED \S+ PR \d+|BLOCKED\b)/

const words = (text) => String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** A real user prompt starts a turn: a string, or a message with a text block (a tool result has none). */
const isUserPrompt = (entry) => {
  const content = entry?.message?.content
  return entry?.type === 'user' && (typeof content === 'string' || (Array.isArray(content) && content.some((b) => b?.type === 'text')))
}

/** The question texts of the AskUserQuestion calls in one assistant entry. */
function askedIn(entry) {
  const content = entry?.message?.content
  if (entry?.type !== 'assistant' || !Array.isArray(content)) return []
  return content
    .filter((block) => block?.type === 'tool_use' && block.name === 'AskUserQuestion')
    .flatMap((block) => (block.input?.questions ?? []).map((q) => q?.question).filter(Boolean).map(String))
}

/** The questions asked with the question tool since the last real user message (the start of the turn), from transcript JSON lines. */
export function turnQuestions(transcript) {
  let questions = []
  for (const line of String(transcript).split('\n')) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue // a broken line is skipped, the rest still counts
    }
    if (isUserPrompt(entry)) questions = []
    questions.push(...askedIn(entry))
  }
  return questions
}

/** True when the reply holds SHINGLE words in a row from the question. */
export function restates(reply, question) {
  const asked = words(question)
  if (asked.length < SHINGLE) return false
  const said = words(reply)
  const grams = new Set()
  for (let i = 0; i + SHINGLE <= said.length; i++) grams.add(said.slice(i, i + SHINGLE).join(' '))
  for (let i = 0; i + SHINGLE <= asked.length; i++) if (grams.has(asked.slice(i, i + SHINGLE).join(' '))) return true
  return false
}

/** Null (the turn ends) or { decision: 'block', reason }. `questions` is what the turn asked (turnQuestions). Pure. */
export function decide(input, questions) {
  if (!input || input.stop_hook_active) return null
  const text = String(input.last_assistant_message || '').trim()
  if (!text || !text.includes('\n')) return null
  const last = text.split('\n').filter((l) => l.trim()).pop() || ''
  if (EXEMPT_LAST_LINE.test(last.trim())) return null
  if (!questions.some((q) => restates(text, q))) return null
  return {
    decision: 'block',
    reason:
      'Your reply repeats the question you asked with the question tool. That question is already on the owner\'s screen. ' +
      'Send the reply again without the restated question: at most one line before the question, or none.',
  }
}

/** Reads the hook input and the transcript, prints the block when there is one. Returns the exit code (always 0). */
export function main(env = process.env, read = () => readFileSync(0, 'utf8')) {
  if (!optedIn(env)) return 0
  let input
  try {
    input = JSON.parse(read())
  } catch {
    return 0
  }
  if (!input || input.stop_hook_active || !input.transcript_path) return 0
  let questions
  try {
    questions = turnQuestions(readFileSync(input.transcript_path, 'utf8'))
  } catch {
    return 0 // no transcript: nothing to compare with
  }
  const result = decide(input, questions)
  if (result) console.log(JSON.stringify(result))
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main()
  } catch (error) {
    process.stderr.write(`reply-style: no-repeat check skipped, error: ${error?.message ?? error}\n`)
    process.exitCode = 0
  }
}
