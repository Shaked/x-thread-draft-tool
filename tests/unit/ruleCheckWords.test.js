// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { outcomeOf, placeIn } from '../../src/utils/writingRules/check.js'

describe('the rule check in words (#1053 Task 7)', () => {
  const none = { findings: [], counts: { errors: 0, warnings: 0 }, unfinished: [], truncated: false }

  it('never says "no problems" when a rule did not finish', () => {
    expect(outcomeOf(none)).toEqual({ tone: 'success', text: 'The app found no problems.' })
    expect(outcomeOf({ ...none, unfinished: ['r1'] })).toEqual({ tone: 'warning', text: '1 rule did not finish, so there may be more.' })
    expect(outcomeOf({ findings: [{}], counts: { errors: 1, warnings: 199 }, unfinished: ['r1', 'r2'], truncated: true }).text)
      .toBe('The app found at least 1 error and 199 warnings. 2 rules did not finish, so there may be more.')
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
