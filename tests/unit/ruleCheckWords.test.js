// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { answerOf, placeIn, stateOf, summaryOf } from '../../src/utils/writingRules/check.js'

describe('the rule check in words (#1053 Task 7)', () => {
  const none = { findings: [], counts: { errors: 0, warnings: 0 }, unfinished: [], truncated: false, questions: [] }
  const asked = (...answers) => ({ answers: answers.map(([result, status = 'current']) => ({ judge: 'jev', result, status, failures: [], posts: null })) })

  it('never says "no problems" when a rule did not finish', () => {
    expect(summaryOf(none)).toEqual({ outcome: 'clear', tone: 'success', text: 'The app found no problems.' })
    expect(summaryOf({ ...none, unfinished: ['r1'] })).toEqual({ outcome: 'open', tone: 'warning', text: '1 rule did not finish, so there may be more.' })
    expect(summaryOf({ ...none, findings: [{}], counts: { errors: 1, warnings: 199 }, unfinished: ['r1', 'r2'], truncated: true }).text)
      .toBe('The check found at least 1 error and 199 warnings. 2 rules did not finish, so there may be more.')
  })

  it('is green only when every question passed too (the top of the panel agrees with what is under it)', () => {
    const top = (...questions) => summaryOf({ ...none, questions })
    // Shaked's screenshot, 2026-12-24: two passed, one failed, one not sure, under "The app found no problems."
    expect(top(asked(['pass']), asked(['pass']), asked(['fail']), asked(['unsure']))).toEqual({ outcome: 'problems', tone: 'danger', text: 'The check found 1 failed question and 1 unsure question.' })
    expect(top(asked(['unsure']), asked(['unsure']))).toEqual({ outcome: 'problems', tone: 'warning', text: 'The check found 2 unsure questions.' })
    expect(top(asked(['pass']), asked(['not_applicable']))).toEqual({ outcome: 'clear', tone: 'success', text: 'No problems found, in the rules or in the questions for an AI.' })
    expect(top(asked(), asked(['pass']))).toEqual({ outcome: 'open', tone: 'info', text: 'The app found no problems. 1 question for an AI still needs an answer.' })
    expect(top(asked(['pass', 'outdated']), asked(['pass', 'partial']), asked(['fail', 'outdated'])).text).toBe('The app found no problems. 3 questions for an AI still need an answer.')
    expect(top(asked(['unsure', 'partial']))).toMatchObject({ outcome: 'problems', text: 'The check found 1 unsure question.' })
    expect(summaryOf({ ...none, findings: [{}], counts: { errors: 0, warnings: 1 }, questions: [asked(['fail', 'partial']), asked()] }))
      .toEqual({ outcome: 'problems', tone: 'danger', text: 'The check found 1 warning and 1 failed question. 1 question for an AI still needs an answer.' })
    expect(summaryOf({ ...none, notAsked: 2 })).toEqual({ outcome: 'open', tone: 'info', text: 'The app found no problems. This draft is locked, so 2 questions for an AI were not asked.' })
    // Two judges: one that failed it wins over one that passed it, and a pass wins over an old answer.
    expect(stateOf(asked(['pass'], ['fail']))).toBe('fail')
    expect(stateOf(asked(['pass'], ['unsure']))).toBe('unsure')
    expect(stateOf(asked(['pass'], ['fail', 'outdated']))).toBe('pass')
    // An answer with reasons decides over Jev's, which has none: a pass over its fail, and a fail over its pass.
    const worded = (result, status = 'current') => ({ judge: 'mcp:grok', result, status, failures: [], posts: null })
    expect(stateOf({ answers: [...asked(['fail']).answers, worded('pass')] })).toBe('pass')
    expect(stateOf({ answers: [...asked(['pass']).answers, worded('fail')] })).toBe('fail')
    expect(stateOf({ answers: [...asked(['fail']).answers, worded('pass', 'outdated')] })).toBe('fail')
    // The panel still shows Jev's answer, without its colour, and says that it is not counted.
    expect(answerOf({ ...asked(['fail']).answers[0], overruled: true }, [])).toMatchObject({ badge: 'Failed, not counted', tone: 'neutral' })
    expect(answerOf(worded('pass'), [])).toMatchObject({ badge: 'Passed', tone: 'success' })
  })

  it('does not call a rule passed when the only judges could not see the image or quoted post it is about', () => {
    const blind = (judge) => ({ judge, result: 'not_applicable', status: 'current', unseen: true, failures: [], posts: null })
    const seen = { judge: 'mcp:claude', result: 'pass', status: 'current', failures: [], posts: null }
    expect(stateOf({ answers: [blind('jev')] })).toBe('unseen')
    expect(stateOf({ answers: [blind('mcp:grok'), blind('jev')] })).toBe('unseen')
    // One judge that could see it settles the rule, and so does a "does not apply" that is not about seeing.
    expect(stateOf({ answers: [blind('mcp:grok'), seen] })).toBe('pass')
    expect(stateOf({ answers: [{ ...blind('mcp:grok'), unseen: undefined }] })).toBe('pass')
    expect(stateOf({ answers: [{ ...blind('mcp:grok'), status: 'outdated' }] })).toBe('open')
    expect(summaryOf({ ...none, questions: [{ answers: [blind('mcp:grok')] }, { answers: [seen] }] }))
      .toEqual({ outcome: 'open', tone: 'info', text: 'The app found no problems. 1 question is about an image or a quoted post that no judge could see: look yourself.' })
    expect(answerOf(blind('mcp:grok'), [])).toMatchObject({ badge: 'Could not see it', tone: 'warning', rows: [{ post_index: null, text: 'This judge could not see the image or the quoted post. Look at it yourself.' }] })
    expect(answerOf({ ...blind('jev'), overruled: true }, [])).toMatchObject({ badge: 'Does not apply, not counted', tone: 'neutral', rows: [] })
  })

  it('says where for every answer that failed or is not sure, and lists many posts in one row', () => {
    const posts = ['a', 'b', 'c'].map((id) => ({ id, text: id }))
    const jev = (result, perPost, probability = null) => answerOf({ judge: 'jev', status: 'current', result, failures: [], probability, posts: perPost }, posts).rows
    expect(jev('fail', null, 0.1)).toEqual([{ post_id: null, post_index: null, quote: '', text: 'Failed. The chance that it passes is 10%.' }])
    expect(jev('unsure', null, 0.5)).toMatchObject([{ post_index: null, text: 'Not sure if it passes.' }])
    const rows = jev('fail', [{ post_id: 'a', result: 'unsure', probability: 0.5 }, { post_id: 'b', result: 'fail', probability: 0.25 }, { post_id: 'c', result: 'unsure', probability: 0.4 }])
    expect(rows).toMatchObject([{ post_index: 2, text: 'Failed. The chance that it passes is 25%.' }, { post_id: null, title: 'Not sure about 2 posts', text: '', posts: [{ post_id: 'a', post_index: 1 }, { post_id: 'c', post_index: 3 }] }])
    expect(jev('fail', [{ post_id: 'a', result: 'fail', probability: 0.2 }, { post_id: 'b', result: 'fail', probability: 0.1 }])[0]).toMatchObject({ title: 'Failed in 2 posts', text: 'The chance that each passes is 10% to 20%.' })
    expect(answerOf({ judge: 'mcp:claude', status: 'current', result: 'fail', failures: [], posts: null }, posts).rows).toMatchObject([{ post_index: null, text: 'No details were given.' }])
    expect(jev('pass', [{ post_id: 'a', result: 'pass', probability: 0.9 }])).toEqual([])
  })

  it('never shows an answer that is open as passed', () => {
    const jev = (status, result, one = result) => answerOf({ judge: 'jev', status, result, failures: [], posts: [{ post_id: 'a', result: one, probability: 0.95 }] }, [{ id: 'a', text: 'x' }])
    expect(jev('current', 'pass')).toMatchObject({ judge: 'Jev', badge: 'Passed', partial: false, rows: [] })
    expect(jev('partial', 'pass')).toMatchObject({ badge: 'Not complete', tone: 'neutral', partial: true })
    expect(jev('partial', 'fail')).toMatchObject({ badge: 'Failed', partial: true })
    expect(jev('outdated', 'pass', 'fail')).toMatchObject({ badge: 'Out of date', rows: [] })
    expect(jev('current', 'unsure')).toMatchObject({ badge: 'Not sure', rows: [{ post_index: 1, text: 'Not sure if it passes.' }] })
  })

  it('finds the post and the words where they are now', () => {
    const posts = [{ id: 'a', text: 'one two one' }, { id: 'b', text: 'three' }]
    const row = { post_id: 'a', post_index: 1, start: 8, end: 11, quote: 'one' }
    expect(placeIn(posts, row)).toEqual({ index: 0, range: [8, 11] })
    expect(placeIn([posts[1], posts[0]], { ...row, start: 0, end: 3 })).toEqual({ index: 1, range: [0, 3] })
    expect(placeIn([{ id: 'a', text: 'changed' }], row)).toEqual({ index: 0, range: null })
    expect(placeIn(posts, { post_id: 'b', post_index: 2, quote: '' })).toEqual({ index: 1, range: null })
    expect(placeIn(posts, { post_id: 'x', post_index: 1, quote: 'one' })).toBeNull()
    // A text area holds a Windows line end as one character.
    expect(placeIn([{ id: 'a', text: 'x\r\ny\r\none' }], { ...row, start: 6, end: 9 })).toEqual({ index: 0, range: [4, 7] })
    // Two posts with one id: the place decides.
    expect(placeIn([posts[0], { id: 'a', text: 'one' }], { ...row, post_index: 2, start: 0, end: 3 }).index).toBe(1)
  })
})
