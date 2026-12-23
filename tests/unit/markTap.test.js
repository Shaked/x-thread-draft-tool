// The tap rules of mark mode (docs/plans/draft-marks.md 3.3): one pure function, so each rule is checked here without a browser.
import { describe, expect, it } from 'vitest'
import { tapOutcome } from '../../src/utils/markTap.js'
import { wordsOf } from '../../src/utils/markWords.js'

// The offsets of the n-th word (0-based) of a text, as the word spans carry them.
const word = (text, n) => wordsOf(text)[n]
const at = (text, quote) => ({ start: text.indexOf(quote), end: text.indexOf(quote) + quote.length })
const mark = (id, kind, text, quote) => ({ id, kind, ...at(text, quote) })

describe('tapOutcome: rule 3, a new mark', () => {
  it('makes a new mark of the chosen kind on an unmarked word', () => {
    const text = 'שלום לכולם, מה שלומכם?'
    expect(tapOutcome({ text, marks: [], word: word(text, 1), kind: 'hebrew' })).toEqual({ type: 'create', ...at(text, 'לכולם') })
  })

  it('answers the same for note: the caller opens the dialog first', () => {
    const text = 'one two'
    expect(tapOutcome({ text, marks: [], word: word(text, 0), kind: 'note' })).toEqual({ type: 'create', start: 0, end: 3 })
  })

  it('does not grow a mark of another kind: a tap beside it makes a new mark', () => {
    const text = 'one two three'
    const marks = [mark('a', 'voice', text, 'one')]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'hebrew' })).toEqual({ type: 'create', ...at(text, 'two') })
  })

  it('does not grow a mark that is not next to the word', () => {
    const text = 'one two three'
    const marks = [mark('a', 'hebrew', text, 'one')]
    expect(tapOutcome({ text, marks, word: word(text, 2), kind: 'hebrew' })).toEqual({ type: 'create', ...at(text, 'three') })
  })

  it('does not grow into another post: the marks given are the post’s own, so the first word of a post makes a new mark', () => {
    // The previous post ends with a marked word; the tapped post has no marks of its own.
    const text = 'second post'
    expect(tapOutcome({ text, marks: [], word: word(text, 0), kind: 'hebrew' })).toEqual({ type: 'create', start: 0, end: 6 })
  })

  it('grows up to 1000 characters, and makes a new mark when growing would pass them (the route limit)', () => {
    const text = `${'x'.repeat(995)} next`
    const marks = [{ id: 'a', kind: 'hebrew', start: 0, end: 995 }]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'hebrew' })).toEqual({ type: 'grow', id: 'a', start: 0, end: 1000 })
    const longer = `${'x'.repeat(996)} next`
    expect(tapOutcome({ text: longer, marks: [{ id: 'a', kind: 'hebrew', start: 0, end: 996 }], word: word(longer, 1), kind: 'hebrew' })).toEqual({ type: 'create', start: 997, end: 1001 })
  })
})

describe('tapOutcome: rule 1, a tap inside a mark', () => {
  it('opens the mark, whatever kind is chosen', () => {
    const text = 'one two three'
    const marks = [mark('a', 'voice', text, 'two')]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'hebrew' })).toEqual({ type: 'open', id: 'a' })
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'voice' })).toEqual({ type: 'open', id: 'a' })
  })

  it('opens a mark that covers only part of the word (a mark made from a selection)', () => {
    const text = 'שלוםעולם next'
    expect(tapOutcome({ text, marks: [{ id: 'a', kind: 'note', start: 2, end: 4 }], word: word(text, 0), kind: 'hebrew' })).toEqual({ type: 'open', id: 'a' })
  })

  it('opens the mark that is drawn on top where two overlap: the one that starts later', () => {
    const text = 'one two three'
    const marks = [
      { id: 'outer', kind: 'hebrew', start: 0, end: 13 },
      { id: 'inner', kind: 'note', start: 4, end: 7 }
    ]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'hebrew' })).toEqual({ type: 'open', id: 'inner' })
    expect(tapOutcome({ text, marks, word: word(text, 0), kind: 'hebrew' })).toEqual({ type: 'open', id: 'outer' })
  })
})

describe('tapOutcome: which mark a tap opens where two overlap (onTop)', () => {
  const text = 'one two three'
  const two = () => word(text, 1)
  const open = (marks) => tapOutcome({ text, marks, word: two(), kind: 'hebrew' })

  it('opens the shorter mark when two start at the same word', () => {
    expect(open([{ id: 'long', kind: 'hebrew', start: 4, end: 13 }, { id: 'short', kind: 'note', start: 4, end: 7 }])).toEqual({ type: 'open', id: 'short' })
    expect(open([{ id: 'short', kind: 'note', start: 4, end: 7 }, { id: 'long', kind: 'hebrew', start: 4, end: 13 }])).toEqual({ type: 'open', id: 'short' })
  })

  it('opens the mark made later on the same range, whatever their order in the list', () => {
    const newer = { id: 'newer', kind: 'note', start: 4, end: 7, created_at: '2026-12-19T10:00:00.000Z' }
    const older = { id: 'older', kind: 'hebrew', start: 4, end: 7, created_at: '2026-12-19T09:00:00.000Z' }
    expect(open([newer, older])).toEqual({ type: 'open', id: 'newer' })
    expect(open([older, newer])).toEqual({ type: 'open', id: 'newer' })
  })

  it('counts a mark with no created_at as the newest, then takes the later one in the list', () => {
    const saved = { id: 'saved', kind: 'hebrew', start: 4, end: 7, created_at: '2026-12-19T09:00:00.000Z' }
    expect(open([{ id: 'unsaved', kind: 'note', start: 4, end: 7 }, saved])).toEqual({ type: 'open', id: 'unsaved' })
    expect(open([{ id: 'a', kind: 'hebrew', start: 4, end: 7 }, { id: 'b', kind: 'note', start: 4, end: 7 }])).toEqual({ type: 'open', id: 'b' })
  })
})

describe('tapOutcome: rule 2, growing a mark', () => {
  it('grows a mark of the chosen kind to the word right after it', () => {
    const text = 'one two three'
    const marks = [mark('a', 'hebrew', text, 'one')]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'hebrew' })).toEqual({ type: 'grow', id: 'a', start: 0, end: 7 })
  })

  it('grows a mark of the chosen kind to the word right before it', () => {
    const text = 'one two three'
    const marks = [mark('a', 'shorter', text, 'three')]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'shorter' })).toEqual({ type: 'grow', id: 'a', start: 4, end: 13 })
  })

  it('takes in what lies between: punctuation and spaces', () => {
    const text = 'שלום, (עולם) יפה'
    const marks = [mark('a', 'clearer', text, 'שלום')]
    const grown = tapOutcome({ text, marks, word: word(text, 1), kind: 'clearer' })
    expect(grown).toEqual({ type: 'grow', id: 'a', start: 0, end: text.indexOf('עולם') + 4 })
    expect(text.slice(grown.start, grown.end)).toBe('שלום, (עולם')
  })

  it('grows across a line break, also an empty line', () => {
    const text = 'סוף השורה\n\nתחילת השורה'
    const marks = [mark('a', 'hebrew', text, 'השורה')]
    const grown = tapOutcome({ text, marks, word: word(text, 2), kind: 'hebrew' })
    expect(grown.type).toBe('grow')
    expect(text.slice(grown.start, grown.end)).toBe('השורה\n\nתחילת')
  })

  it('grows the earlier mark when marks of the chosen kind touch the word on both sides', () => {
    const text = 'one two three'
    const marks = [mark('after', 'hebrew', text, 'three'), mark('before', 'hebrew', text, 'one')]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'hebrew' })).toEqual({ type: 'grow', id: 'before', start: 0, end: 7 })
  })

  it('grows a note mark too, with no dialog', () => {
    const text = 'one two'
    const marks = [mark('n', 'note', text, 'one')]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'note' })).toEqual({ type: 'grow', id: 'n', start: 0, end: 7 })
  })

  it('grows a mark of the chosen kind beside the word even when a mark of another kind is on the other side', () => {
    const text = 'one two three'
    const marks = [mark('v', 'voice', text, 'one'), mark('h', 'hebrew', text, 'three')]
    expect(tapOutcome({ text, marks, word: word(text, 1), kind: 'hebrew' })).toEqual({ type: 'grow', id: 'h', start: 4, end: 13 })
  })

  it('keeps UTF-16 offsets after an emoji', () => {
    const text = '🙂 שלום עולם'
    const marks = [mark('a', 'hebrew', text, 'שלום')]
    const grown = tapOutcome({ text, marks, word: word(text, 2), kind: 'hebrew' })
    expect(text.slice(grown.start, grown.end)).toBe('שלום עולם')
    expect(grown.start).toBe(3)
  })
})

describe('tapOutcome: rule 4, spaces and other taps', () => {
  it('counts a tap on a space as a tap on the word before it (the space span carries that word’s offsets)', () => {
    const text = 'one   two'
    // The run of spaces has the offsets of "one" (src/utils/markWords.js tokensOf).
    expect(tapOutcome({ text, marks: [], word: { start: 0, end: 3 }, kind: 'hebrew' })).toEqual({ type: 'create', start: 0, end: 3 })
    expect(tapOutcome({ text, marks: [mark('a', 'voice', text, 'one')], word: { start: 0, end: 3 }, kind: 'hebrew' })).toEqual({ type: 'open', id: 'a' })
  })

  it('does nothing for offsets that are not a word of the text', () => {
    const text = 'one two'
    expect(tapOutcome({ text, marks: [], word: { start: 1, end: 3 }, kind: 'hebrew' })).toEqual({ type: 'none' })
    expect(tapOutcome({ text: '', marks: [], word: { start: 0, end: 0 }, kind: 'hebrew' })).toEqual({ type: 'none' })
    expect(tapOutcome({ text, marks: [], word: { start: Number.NaN, end: Number.NaN }, kind: 'hebrew' })).toEqual({ type: 'none' })
  })

  it('depends only on the text, the marks and the kind: the same tap gives the same answer', () => {
    const text = 'one two three'
    const input = { text, marks: [mark('a', 'hebrew', text, 'one')], word: word(text, 1), kind: 'hebrew' }
    expect(tapOutcome(input)).toEqual(tapOutcome(structuredClone(input)))
  })
})
