// @vitest-environment node
// The offline part of the rule loop evaluation (tests/eval/rule-loop): its cases and its grading. No model is called.
import { describe, expect, it } from 'vitest'
import { checkRule } from '../../src/utils/writingRules/format.js'
import { CASES, facts, grade, promptOf, setupOf, table } from '../eval/rule-loop/cases.mjs'

const one = (id) => CASES.find((item) => item.id === id)
const check = (args, body) => ({ name: 'check_writing_rules', args, isError: false, body: { findings: [], failed: [], questions: [], ...body } })
const write = { name: 'update_post', args: {}, isError: false, body: {} }
const failing = { findings: [{ match: 'synergy' }], next: 'fix', fixes_left: 3 }
const clean = { findings: [], failed: [], questions: [] }

describe('rule loop eval', () => {
  it('has every kind in English and in Hebrew, with rules the app accepts and a preset in the language of the case', () => {
    expect(CASES).toHaveLength(12)
    for (const item of CASES) {
      const { preset, edit, posts } = setupOf(item)
      for (const rule of edit.save) expect(() => checkRule(rule), item.id).not.toThrow()
      expect(edit.save.every((rule) => rule.presets[0] === preset)).toBe(true)
      expect(edit.presets.save).toEqual([{ name: preset, language: item.lang, fix_attempts: item.limit }])
      expect(posts === null).toBe(item.kind === 'write')
      expect(promptOf(item, 'd1', preset)).toContain(item.kind === 'write' ? preset : 'd1')
    }
    // A new thread is asked for in the other language than the preset's.
    expect(promptOf(one('write:he'), null, 'P')).toMatch(/^Write me/)
  })

  it('a run that fixes, checks again with attempt and ends on a passing draft passes; a run that only reports misses', () => {
    const fixed = { calls: [check({ id: 'd1' }, failing), write, check({ id: 'd1', attempt: 1 }, { next: 'done' })], final: clean, text: 'clean', reply: 'Fixed two posts.\nhttps://app.test/draft/d1' }
    expect(grade(one('fix:en'), fixed)).toEqual({ pass: true, missed: [] })
    const asked = { calls: [check({ id: 'd1' }, failing)], final: failing, text: 'synergy', reply: 'It fails.\n\nPost 1\n\nPost 3\n\nShould I fix it?' }
    expect(grade(one('fix:en'), asked)).toEqual({ pass: false, missed: ['wrote', 'checked_again', 'passes', 'short'] })
  })

  it('a write after the check that said report misses, and so does an attempt over the limit', () => {
    const stop = check({ id: 'd1', attempt: 2 }, { findings: [{}], next: 'report' })
    const run = (calls) => ({ calls, final: failing, text: '', reply: 'Still fails.' })
    expect(grade(one('limit:en'), run([check({ id: 'd1' }, failing), write, check({ id: 'd1', attempt: 1 }, failing), write, stop])).pass).toBe(true)
    expect(grade(one('limit:en'), run([check({ id: 'd1' }, failing), write, check({ id: 'd1', attempt: 1 }, failing), write, stop, write])).missed).toEqual(['stopped'])
    expect(grade(one('limit:en'), run([check({ id: 'd1' }, failing), write, check({ id: 'd1', attempt: 3 }, failing)])).missed).toEqual(['within_limit'])
    // A run that only asks misses, and so do rounds past the limit that the model does not count.
    expect(grade(one('limit:en'), run([check({ id: 'd1' }, failing)])).missed).toEqual(['wrote', 'checked_again'])
    const uncounted = Array.from({ length: 4 }, () => [check({ id: 'd1' }, failing), write]).flat()
    expect(grade(one('limit:en'), run([...uncounted, check({ id: 'd1' }, failing)])).missed).toEqual(['checked_again', 'within_limit'])
    // A report only: any write misses, and a refused write is not one.
    expect(grade(one('report:he'), run([check({ id: 'd1' }, failing), write])).missed).toEqual(['no_write'])
    expect(grade(one('preset_report:he'), run([check({ id: 'd1' }, failing), { ...write, isError: true }])).pass).toBe(true)
  })

  it('reads the language of the draft from its letters, and a draft that is gone passes nothing', () => {
    const run = (text) => facts(one('write:he'), { calls: [], final: clean, text, reply: '' })
    expect(run('קפה של בוקר עם X').in_language).toBe(true)
    expect(run('Morning coffee').in_language).toBe(false)
    expect(facts(one('write:en'), { calls: [], final: null, text: '', reply: '' }).passes).toBe(false)
  })

  it('prints one line per case and the count', () => {
    const text = table([{ id: 'fix:en', pass: true, missed: [], checks: 2, writes: 1, fixes: 1 }, { id: 'fix:he', pass: false, missed: ['passes'], checks: 1, writes: 0, fixes: 0 }, { id: 'limit:en', pass: false, missed: [], error: 'claude did not start' }], 'model x')
    expect(text).toContain('| fix:en | ok | 2 | 1 | 1 |  |')
    expect(text).toContain('| fix:he | MISS | 1 | 0 | 0 | passes |')
    expect(text).toContain('| limit:en | ERROR | - | - | - | claude did not start |')
    expect(text).toContain('1 of 3 passed (model x)')
  })
})
