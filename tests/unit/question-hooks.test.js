// @vitest-environment node
// Hooks for owner questions (issue #797): the question-tool hook (PreToolUse on AskUserQuestion) and the no-repeat Stop hook.
// No model, no network. The CLI runs are real processes: stdin in, exit code and stdout or stderr out. Every hook must fail open.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { decide as decideQuestion, questionText } from '../../plugins/reply-style/scripts/question-hook.mjs'
import { decide as decideNoRepeat, restates, turnContent, turnQuestions, main as noRepeatMain } from '../../plugins/reply-style/scripts/no-repeat-stop.mjs'
import { main as questionMain } from '../../plugins/reply-style/scripts/question-hook.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const QUESTION_HOOK = join(ROOT, 'plugins/reply-style/scripts/question-hook.mjs')
const NO_REPEAT_HOOK = join(ROOT, 'plugins/reply-style/scripts/no-repeat-stop.mjs')
const fixture = (name) => readFileSync(new URL(`./fixtures/reply-lint/golden/question/${name}`, import.meta.url), 'utf8')
const OPTION = /^Option "(.+?)":\s*(.*)$/

/** The AskUserQuestion call a fixture stands for: its non-option lines are the question, each Option line an option. */
function toolCall(name) {
  const lines = fixture(name).split('\n').filter(Boolean)
  const options = lines
    .filter((l) => OPTION.test(l))
    .map((l) => ({ label: OPTION.exec(l)[1], description: OPTION.exec(l)[2] }))
  const question = lines.filter((l) => !OPTION.test(l)).join('\n')
  return { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question, header: 'Fixture', multiSelect: false, options }] } }
}

let dir
let marker
let noMarker
let brokenProject
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'question-hooks-'))
  marker = join(dir, 'reply-style-owner')
  noMarker = join(dir, 'no-such-marker')
  writeFileSync(marker, '')
  brokenProject = join(dir, 'broken-project')
  mkdirSync(join(brokenProject, '.claude'), { recursive: true })
  writeFileSync(join(brokenProject, '.claude', 'agent-kit.json'), '{ not json')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Runs a hook script as Claude Code does: JSON on stdin, the environment, exit code and both streams out. */
function run(script, input, env = {}) {
  const result = spawnSync(process.execPath, [script], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT, REPLY_STYLE_OWNER_MARKER: marker, ...env },
    encoding: 'utf8',
    timeout: 10000,
  })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('question hook (PreToolUse on AskUserQuestion)', () => {
  it('builds the text the lint reads: the question, then one Option line per option', () => {
    expect(questionText({ question: 'Ready?', options: [{ label: 'Yes', description: 'Merge it now.' }] })).toBe('Ready?\nOption "Yes": Merge it now.')
  })

  it('blocks the question from #777 (the example): it fails the no-default and first-lines rules', () => {
    const out = decideQuestion(toolCall('bad-shaked-example.md'))
    expect(out).not.toBeNull()
    const text = out.lines.join('\n')
    expect(text).toContain('no-default')
    expect(text).toContain('question-start')
  })

  it('lets the plain rewrite of that question through', () => {
    expect(decideQuestion(toolCall('good-1.md'))).toBeNull()
  })

  it('ignores other tools, and a call with no questions', () => {
    expect(decideQuestion({ tool_name: 'Bash', tool_input: { command: 'ls' } })).toBeNull()
    expect(decideQuestion({ tool_name: 'AskUserQuestion', tool_input: {} })).toBeNull()
    expect(decideQuestion(null)).toBeNull()
  })

  it('exits 2 with the failing rules on stderr when the owner is opted in and the question fails', () => {
    const out = run(QUESTION_HOOK, toolCall('bad-shaked-example.md'))
    expect(out.code).toBe(2)
    expect(out.stderr).toContain('no-default')
    expect(out.stdout).toBe('')
  })

  it('exits 0 when the question is plain', () => {
    const out = run(QUESTION_HOOK, toolCall('good-1.md'))
    expect(out.code).toBe(0)
    expect(out.stderr).toBe('')
  })

  it('does nothing in a session without the marker file (task sessions are not affected)', () => {
    const out = run(QUESTION_HOOK, toolCall('bad-shaked-example.md'), { REPLY_STYLE_OWNER_MARKER: noMarker })
    expect(out.code).toBe(0)
    expect(out.stderr).toBe('')
  })

  it('lets a malformed question entry through (exit 0), and still checks the well-formed ones', () => {
    expect(decideQuestion({ tool_name: 'AskUserQuestion', tool_input: { questions: [null] } })).toBeNull()
    expect(decideQuestion({ tool_name: 'AskUserQuestion', tool_input: { questions: ['text', 3] } })).toBeNull()
    expect(decideQuestion({ tool_name: 'AskUserQuestion', tool_input: { questions: [null, toolCall('bad-shaked-example.md').tool_input.questions[0]] } }))
      .toMatchObject({ lines: expect.arrayContaining([expect.stringMatching(/^question 2, line/)]) })
    expect(questionText({ question: 'Ready?', options: [null, { label: 'Yes', description: 'Merge it now.' }] }))
      .toBe('Ready?\nOption "Yes": Merge it now.')
    const out = run(QUESTION_HOOK, { tool_name: 'AskUserQuestion', tool_input: { questions: [null] } })
    expect(out.code).toBe(0)
    expect(out.stderr).toBe('')
  })

  it('fails open: bad JSON, a missing tool input, and a broken config all let the question through', () => {
    expect(run(QUESTION_HOOK, 'not json at all').code).toBe(0)
    expect(run(QUESTION_HOOK, '').code).toBe(0)
    expect(run(QUESTION_HOOK, { tool_name: 'AskUserQuestion' }).code).toBe(0)
    const broken = run(QUESTION_HOOK, toolCall('bad-shaked-example.md'), { CLAUDE_PROJECT_DIR: brokenProject })
    expect(broken.code).toBe(0)
    expect(broken.stderr).toContain('config broken')
  })

  it('fails open when reading stdin throws (main returns 0, not an error)', () => {
    expect(
      questionMain({ REPLY_STYLE_OWNER_MARKER: marker }, () => {
        throw new Error('stdin gone')
      })
    ).toBe(0)
  })
})

describe('no-repeat Stop hook', () => {
  const asked = 'Encryption stats are ready except for one missing number. Add the count first, or merge now and track the count as a follow-up task.'
  const transcript = [
    { type: 'user', message: { content: 'Check the encryption stats.' } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', input: { questions: [{ question: asked }] } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'answered' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }] } },
  ]
    .map((e) => JSON.stringify(e))
    .join('\n')

  it('counts the chat text written before the question in the same turn (review finding on #799)', () => {
    const before = { type: 'assistant', message: { content: [{ type: 'text', text: `Encryption stats are ready except for one missing number.` }, { type: 'tool_use', name: 'AskUserQuestion', input: { questions: [{ question: asked }] } }] } }
    const turn = turnContent([JSON.stringify({ type: 'user', message: { content: 'Go.' } }), JSON.stringify(before)].join('\n'))
    expect(turn.texts).toEqual(['Encryption stats are ready except for one missing number.'])
    // The final message is clean and one line, but the prose before the question restates it: the turn is sent back.
    const out = decideNoRepeat({ last_assistant_message: 'Thanks.\nWaiting for your choice.' }, turn.questions, turn.texts)
    expect(out.decision).toBe('block')
    // The same clean final message with no restating prose before it passes.
    expect(decideNoRepeat({ last_assistant_message: 'Thanks.\nWaiting for your choice.' }, turn.questions, ['Let me check.'])).toBeNull()
  })

  // Claude Code writes the final message to the transcript before the Stop hook runs: the last assistant entry is the reply itself.
  const transcriptEnding = (final) =>
    [
      JSON.stringify({ type: 'user', message: { content: 'Go.' } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', input: { questions: [{ question: asked }] } }] } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: final }] } }),
    ].join('\n')

  it('does not compare a final reply with itself: one-line, PUSHED and BLOCKED replies pass (review fix round 1 on #799)', () => {
    const one = 'Encryption stats are ready except for one missing number.'
    for (const final of [one, `${one}\nPUSHED 1a2b3c4 PR 12`, `${one}\nBLOCKED waiting on a decision`]) {
      const turn = turnContent(transcriptEnding(final))
      expect(decideNoRepeat({ last_assistant_message: final }, turn.questions, turn.texts), final).toBeNull()
    }
  })

  it('still flags a real repeat when the transcript holds the final reply', () => {
    const final = 'Intro line.\nEncryption stats are ready except for one missing number, please choose.'
    const turn = turnContent(transcriptEnding(final))
    expect(decideNoRepeat({ last_assistant_message: final }, turn.questions, turn.texts).decision).toBe('block')
  })

  it('reads the questions asked since the last user prompt, skipping broken lines', () => {
    expect(turnQuestions(`${transcript}\nnot json`)).toEqual([asked])
    const newer = [{ type: 'user', message: { content: 'Next.' } }].map((e) => JSON.stringify(e)).join('\n')
    expect(turnQuestions(`${transcript}\n${newer}`)).toEqual([])
  })

  it('finds a restated question: eight words in a row from the question', () => {
    expect(restates(`Encryption stats are ready except for one missing number. Pick one.`, asked)).toBe(true)
    expect(restates('Done. Nothing else to report today.', asked)).toBe(false)
  })

  it('blocks a reply that restates the question, once', () => {
    const reply = 'Here is the situation.\nEncryption stats are ready except for one missing number, so please choose.'
    const out = decideNoRepeat({ last_assistant_message: reply }, [asked])
    expect(out.decision).toBe('block')
    expect(out.reason).toContain('repeats the question')
    expect(decideNoRepeat({ last_assistant_message: reply, stop_hook_active: true }, [asked])).toBeNull()
  })

  it('exempts a one-line reply, a PUSHED or BLOCKED last line, and a reply that does not restate', () => {
    const restated = 'Encryption stats are ready except for one missing number.'
    expect(decideNoRepeat({ last_assistant_message: restated }, [asked])).toBeNull()
    expect(decideNoRepeat({ last_assistant_message: `${restated}\nPUSHED 1a2b3c4 PR 12` }, [asked])).toBeNull()
    expect(decideNoRepeat({ last_assistant_message: `${restated}\nBLOCKED waiting on a decision` }, [asked])).toBeNull()
    expect(decideNoRepeat({ last_assistant_message: 'Two lines.\nNothing else changed in this turn at all.' }, [asked])).toBeNull()
  })

  it('exits 0 with a block on stdout when opted in and the reply restates; silent when not opted in', () => {
    const tfile = join(dir, 'transcript.jsonl')
    writeFileSync(tfile, transcript)
    const input = { last_assistant_message: 'Intro line.\nEncryption stats are ready except for one missing number, please choose.', transcript_path: tfile }
    const out = run(NO_REPEAT_HOOK, input)
    expect(out.code).toBe(0)
    expect(JSON.parse(out.stdout).decision).toBe('block')
    const off = run(NO_REPEAT_HOOK, input, { REPLY_STYLE_OWNER_MARKER: noMarker })
    expect(off.stdout).toBe('')
    expect(off.code).toBe(0)
  })

  it('fails open: a missing transcript, bad JSON or a thrown read ends the turn', () => {
    expect(run(NO_REPEAT_HOOK, { last_assistant_message: 'a\nb', transcript_path: join(dir, 'missing.jsonl') })).toMatchObject({ code: 0, stdout: '' })
    expect(run(NO_REPEAT_HOOK, 'not json').code).toBe(0)
    expect(
      noRepeatMain({ REPLY_STYLE_OWNER_MARKER: marker }, () => {
        throw new Error('stdin gone')
      })
    ).toBe(0)
  })
})
