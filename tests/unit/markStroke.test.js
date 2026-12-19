// The rules of a finger stroke (docs/plans/draft-marks-brush.md 3.3 and 3.4): pure functions, so each rule is checked here without a browser.
import { describe, expect, it } from 'vitest'
import { applyOutcome, onTop, strokeOutcome, strokeRange } from '../../src/utils/markStroke.js'
import { wordsOf } from '../../src/utils/markWords.js'

const word = (text, n) => wordsOf(text)[n]
const at = (text, quote) => ({ start: text.indexOf(quote), end: text.indexOf(quote) + quote.length })
const mark = (id, kind, text, quote, extra = {}) => ({ id, kind, ...at(text, quote), ...extra })
const range = (text, quote) => at(text, quote)
const TEXT = 'one two three four five'

describe('strokeRange', () => {
  it('runs from the first word to the word under the finger, forwards', () => {
    expect(strokeRange(TEXT, word(TEXT, 0), word(TEXT, 2))).toEqual(at(TEXT, 'one two three'))
  })

  it('is the same range when the finger ends on an earlier word than it began on', () => {
    expect(strokeRange(TEXT, word(TEXT, 3), word(TEXT, 1))).toEqual(at(TEXT, 'two three four'))
    expect(strokeRange(TEXT, word(TEXT, 3), word(TEXT, 1))).toEqual(strokeRange(TEXT, word(TEXT, 1), word(TEXT, 3)))
  })

  it('is one word when the first and the current word are the same', () => {
    expect(strokeRange(TEXT, word(TEXT, 1), word(TEXT, 1))).toEqual(at(TEXT, 'two'))
  })

  it('can turn round past the first word', () => {
    expect(strokeRange(TEXT, word(TEXT, 2), word(TEXT, 3))).toEqual(at(TEXT, 'three four'))
    expect(strokeRange(TEXT, word(TEXT, 2), word(TEXT, 0))).toEqual(at(TEXT, 'one two three'))
  })

  it('crosses a line break and an empty line', () => {
    const text = 'one two\n\nthree four'
    expect(strokeRange(text, word(text, 1), word(text, 2))).toEqual(at(text, 'two\n\nthree'))
  })

  it('counts UTF-16 units: offsets after an emoji', () => {
    const text = 'a 😀 b c'
    const words = wordsOf(text)
    expect(words[1]).toEqual({ start: 2, end: 4 })
    expect(strokeRange(text, words[1], words[3])).toEqual({ start: 2, end: text.length })
  })

  it('gives the same answer in a Hebrew text and an English one with the same word offsets (the order is the text’s, never the screen’s)', () => {
    const english = 'abc def ghi jkl'
    const hebrew = 'אבג דהו זחט יכל'
    expect(wordsOf(hebrew)).toEqual(wordsOf(english))
    for (const [a, b] of [[0, 2], [3, 1], [2, 2]]) {
      expect(strokeRange(hebrew, word(hebrew, a), word(hebrew, b))).toEqual(strokeRange(english, word(english, a), word(english, b)))
    }
  })

  it('is null past 1000 units, and exactly 1000 is allowed', () => {
    const long = `${'a'.repeat(499)} ${'b'.repeat(500)} c`
    const words = wordsOf(long)
    expect(strokeRange(long, words[0], words[1])).toEqual({ start: 0, end: 1000 })
    expect(strokeRange(long, words[0], words[2])).toBeNull()
  })

  it('is null for a word that is missing or lies outside the text', () => {
    expect(strokeRange(TEXT, undefined, word(TEXT, 0))).toBeNull()
    expect(strokeRange('one', { start: 0, end: 3 }, { start: 10, end: 14 })).toBeNull()
  })
})

describe('strokeOutcome: rule 1, a new mark', () => {
  it('creates a mark on a range with no mark of the kind near it', () => {
    expect(strokeOutcome({ text: TEXT, marks: [], range: range(TEXT, 'two three'), kind: 'hebrew' })).toEqual({ type: 'create', ...at(TEXT, 'two three') })
  })

  it('creates a mark on one word', () => {
    expect(strokeOutcome({ text: TEXT, marks: [], range: range(TEXT, 'two'), kind: 'hebrew' })).toEqual({ type: 'create', ...at(TEXT, 'two') })
  })

  it('creates a mark when a mark of the kind is two words away', () => {
    const marks = [mark('a', 'hebrew', TEXT, 'one')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'three'), kind: 'hebrew' })).toEqual({ type: 'create', ...at(TEXT, 'three') })
  })

  it('answers create for note too: the caller opens the dialog', () => {
    expect(strokeOutcome({ text: TEXT, marks: [], range: range(TEXT, 'two'), kind: 'note' })).toEqual({ type: 'create', ...at(TEXT, 'two') })
  })

  it('never changes a mark of another kind: the stroke makes its own mark over it', () => {
    const marks = [mark('a', 'voice', TEXT, 'one two')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'hebrew' })).toEqual({ type: 'create', ...at(TEXT, 'two three') })
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'three'), kind: 'hebrew' })).toEqual({ type: 'create', ...at(TEXT, 'three') })
  })
})

describe('strokeOutcome: rule 2, joining marks of the chosen kind', () => {
  it('joins a mark right before the stroke', () => {
    const marks = [mark('a', 'hebrew', TEXT, 'one two')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'three four'), kind: 'hebrew' })).toEqual({
      type: 'merge', id: 'a', ...at(TEXT, 'one two three four'), absorb: []
    })
  })

  it('joins a mark right after the stroke', () => {
    const marks = [mark('a', 'hebrew', TEXT, 'four five')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'hebrew' })).toEqual({
      type: 'merge', id: 'a', ...at(TEXT, 'two three four five'), absorb: []
    })
  })

  it('joins a mark under the stroke that sticks out on one side', () => {
    const marks = [mark('a', 'hebrew', TEXT, 'one two')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'hebrew' })).toEqual({
      type: 'merge', id: 'a', ...at(TEXT, 'one two three'), absorb: []
    })
  })

  it('joins a mark on both sides', () => {
    const marks = [mark('a', 'hebrew', TEXT, 'one'), mark('b', 'hebrew', TEXT, 'four five')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'hebrew' })).toEqual({
      type: 'merge', id: 'a', ...at(TEXT, TEXT), absorb: ['b']
    })
  })

  it('bridges two marks with a stroke over the gap: the earlier is the keeper and the other is absorbed', () => {
    const marks = [mark('b', 'hebrew', TEXT, 'four'), mark('a', 'hebrew', TEXT, 'one')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'hebrew' })).toMatchObject({ type: 'merge', id: 'a', absorb: ['b'] })
  })

  it('the keeper is the earliest mark that has a note, even when an earlier one has none', () => {
    const marks = [mark('a', 'note', TEXT, 'one'), mark('b', 'note', TEXT, 'four', { note: 'mine' })]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'note' })).toEqual({
      type: 'merge', id: 'b', ...at(TEXT, TEXT.slice(0, 18)), absorb: ['a']
    })
  })

  it('a mark with a note that is not the keeper stays as it is, with its own range (I-B3)', () => {
    const marks = [mark('a', 'note', TEXT, 'one', { note: 'first' }), mark('b', 'note', TEXT, 'four', { note: 'second' })]
    const outcome = strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'note' })
    expect(outcome).toEqual({ type: 'merge', id: 'a', ...at(TEXT, 'one two three'), absorb: [] })
  })

  it('does not change a mark of another kind that lies in the way', () => {
    const marks = [mark('a', 'hebrew', TEXT, 'one'), mark('x', 'voice', TEXT, 'two')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'hebrew' })).toEqual({
      type: 'merge', id: 'a', ...at(TEXT, 'one two three'), absorb: []
    })
  })

  it('a join for note does not need a dialog: the same merge answer', () => {
    const marks = [mark('a', 'note', TEXT, 'one', { note: 'n' })]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two'), kind: 'note' }).type).toBe('merge')
  })
})

describe('strokeOutcome: rules 3 and 4', () => {
  const long = `${'a'.repeat(600)} ${'b'.repeat(300)} ${'c'.repeat(200)}`

  it('a join that would pass 1000 makes a new mark on the stroke’s range (rule 3)', () => {
    const [a, b, c] = wordsOf(long)
    const marks = [{ id: 'a', kind: 'hebrew', ...a }]
    const stroke = { start: b.start, end: c.end }
    expect(strokeOutcome({ text: long, marks, range: stroke, kind: 'hebrew' })).toEqual({ type: 'create', ...stroke })
  })

  it('a join of exactly 1000 is allowed', () => {
    const text = `${'a'.repeat(500)} ${'b'.repeat(499)}`
    const [a, b] = wordsOf(text)
    expect(strokeOutcome({ text, marks: [{ id: 'a', kind: 'hebrew', ...a }], range: b, kind: 'hebrew' })).toMatchObject({ type: 'merge', start: 0, end: 1000 })
  })

  it('a stroke inside a mark of its kind does nothing (rule 4)', () => {
    const marks = [mark('a', 'hebrew', TEXT, 'one two three four')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two three'), kind: 'hebrew' })).toEqual({ type: 'none' })
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'one'), kind: 'hebrew' })).toEqual({ type: 'none' })
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'one two three four'), kind: 'hebrew' })).toEqual({ type: 'none' })
  })

  it('a stroke on one word of a mark of its kind does nothing', () => {
    const marks = [mark('a', 'hebrew', TEXT, 'one two')]
    expect(strokeOutcome({ text: TEXT, marks, range: range(TEXT, 'two'), kind: 'hebrew' })).toEqual({ type: 'none' })
  })

  it('does nothing for a range that is empty or longer than 1000', () => {
    expect(strokeOutcome({ text: TEXT, marks: [], range: null, kind: 'hebrew' })).toEqual({ type: 'none' })
    expect(strokeOutcome({ text: TEXT, marks: [], range: { start: 0, end: 1001 }, kind: 'hebrew' })).toEqual({ type: 'none' })
  })
})

describe('applyOutcome', () => {
  const marks = [mark('a', 'hebrew', TEXT, 'one two', { created_at: 't1', note: 'n' }), mark('b', 'hebrew', TEXT, 'four')]

  it('create adds the preview mark with no created_at', () => {
    const next = applyOutcome(marks, { type: 'create', start: 8, end: 13 }, 'voice')
    expect(next).toHaveLength(3)
    expect(next[2]).toEqual({ id: 'preview', kind: 'voice', start: 8, end: 13 })
    expect(next[2]).not.toHaveProperty('created_at')
    expect(marks).toHaveLength(2)
  })

  it('merge gives the keeper the joined range and leaves out the absorbed marks', () => {
    const next = applyOutcome(marks, { type: 'merge', id: 'a', start: 0, end: 18, absorb: ['b'] }, 'hebrew')
    expect(next).toEqual([{ ...marks[0], start: 0, end: 18 }])
    expect(marks[0].end).toBe(7)
  })

  it('none changes nothing', () => {
    expect(applyOutcome(marks, { type: 'none' }, 'hebrew')).toEqual(marks)
  })
})

describe('onTop: the drawing rule (3.4)', () => {
  const m = (start, end, extra = {}) => ({ id: `${start}-${end}`, start, end, ...extra })

  it('the one that starts later is on top', () => {
    expect(onTop(m(4, 9), m(0, 20))).toBeGreaterThan(0)
    expect(onTop(m(0, 20), m(4, 9))).toBeLessThan(0)
  })

  it('on the same start the shorter one is on top, so a mark inside another always shows', () => {
    expect(onTop(m(4, 7), m(4, 13))).toBeGreaterThan(0)
    expect(onTop(m(4, 13), m(4, 7))).toBeLessThan(0)
  })

  it('on the same range the one made later is on top', () => {
    expect(onTop(m(4, 7, { created_at: '2026-12-19T10:00:00.000Z' }), m(4, 7, { created_at: '2026-12-19T09:00:00.000Z' }))).toBeGreaterThan(0)
    expect(onTop(m(4, 7, { created_at: '2026-12-19T09:00:00.000Z' }), m(4, 7, { created_at: '2026-12-19T10:00:00.000Z' }))).toBeLessThan(0)
  })

  it('a mark with no created_at (not saved yet, or the preview) is the newest', () => {
    expect(onTop(m(4, 7), m(4, 7, { created_at: '2026-12-19T10:00:00.000Z' }))).toBeGreaterThan(0)
    expect(onTop(m(4, 7, { created_at: '2026-12-19T10:00:00.000Z' }), m(4, 7))).toBeLessThan(0)
  })

  it('answers 0 when nothing tells two marks apart: the caller takes the later one in the list', () => {
    expect(onTop(m(4, 7), m(4, 7))).toBe(0)
    expect(onTop(m(4, 7, { created_at: 't' }), m(4, 7, { created_at: 't' }))).toBe(0)
  })
})
