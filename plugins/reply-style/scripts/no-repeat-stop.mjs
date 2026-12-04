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

/** The text blocks of one assistant entry: the chat text written in the turn, before or after a question. */
function assistantTexts(entry) {
  const content = entry?.message?.content
  if (entry?.type !== 'assistant' || !Array.isArray(content)) return []
  return content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text)
}

/** The current turn from transcript JSON lines: the questions asked with the question tool, and the chat text written in the turn. */
export function turnContent(transcript) {
  const turn = { questions: [], texts: [] }
  for (const line of String(transcript).split('\n')) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue // a broken line is skipped, the rest still counts
    }
    if (isUserPrompt(entry)) {
      turn.questions = []
      turn.texts = []
    }
    turn.questions.push(...askedIn(entry))
    turn.texts.push(...assistantTexts(entry))
  }
  return turn
}

/** The questions asked with the question tool since the last real user message. */
export function turnQuestions(transcript) {
  return turnContent(transcript).questions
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

/**
 * Null (the turn ends) or { decision: 'block', reason }. `questions` is what the turn asked, `earlier` the chat text written
 * before the final message in the turn (both from turnContent). The final message is exempt when it is one line or ends with
 * PUSHED/BLOCKED; earlier chat text is always compared, since the question is on screen either way. Pure.
 */
export function decide(input, questions, earlier = []) {
  if (!input || input.stop_hook_active) return null
  const final = String(input.last_assistant_message || '').trim()
  const lines = final.split('\n').filter((l) => l.trim())
  const finalChecked = final.includes('\n') && !EXEMPT_LAST_LINE.test((lines[lines.length - 1] || '').trim())
  // The transcript already holds the final message, so it is left out of `earlier`: otherwise a reply is compared with itself.
  const prior = earlier.map((t) => String(t).trim()).filter((t) => t && t !== final)
  const replies = [...prior, ...(finalChecked ? [final] : [])]
  if (!replies.some((reply) => questions.some((q) => restates(reply, q)))) return null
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
  let turn
  try {
    turn = turnContent(readFileSync(input.transcript_path, 'utf8'))
  } catch {
    return 0 // no transcript: nothing to compare with
  }
  const result = decide(input, turn.questions, turn.texts)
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
