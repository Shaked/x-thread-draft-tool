// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { tokensOf, wordsOf } from '../../src/utils/markWords.js'

// The words of a text as strings, cut with the offsets wordsOf gives (UTF-16 code units, as slice counts them).
const wordTexts = (text) => wordsOf(text).map(({ start, end }) => text.slice(start, end))

describe('wordsOf (docs/plans/draft-marks.md 3.3)', () => {
  it('splits on white space, with offsets into the text', () => {
    expect(wordsOf('one two  three')).toEqual([{ start: 0, end: 3 }, { start: 4, end: 7 }, { start: 9, end: 14 }])
    expect(wordsOf('')).toEqual([])
    expect(wordsOf('   \n ')).toEqual([])
  })

  it('trims brackets, quote marks and sentence punctuation from both ends', () => {
    expect(wordTexts('(שלום) "hello," world!? end… «quoted» “curly”')).toEqual(['שלום', 'hello', 'world', 'end', 'quoted', 'curly'])
  })

  it('keeps an acronym with an inner quote mark whole and trims only its comma: צה"ל,', () => {
    expect(wordTexts('צה"ל,')).toEqual(['צה"ל'])
  })

  it('keeps hyphenated words, prefixed words and links as one word each', () => {
    expect(wordTexts('בית־ספר ה-AI https://example.com/a?b=1#c, user@example.com')).toEqual(['בית־ספר', 'ה-AI', 'https://example.com/a?b=1#c', 'user@example.com'])
  })

  it('keeps a Hebrew prefix letter as part of the word', () => {
    expect(wordTexts('והשרשור בבית שלי')).toEqual(['והשרשור', 'בבית', 'שלי'])
  })

  it('splits mixed Hebrew and English only at spaces', () => {
    expect(wordTexts('אני משתמש ב-GitHub וב־X כל יום')).toEqual(['אני', 'משתמש', 'ב-GitHub', 'וב־X', 'כל', 'יום'])
  })

  it('keeps a run made only of edge characters whole', () => {
    expect(wordTexts('a ... b ?! c ()')).toEqual(['a', '...', 'b', '?!', 'c', '()'])
    expect(wordTexts('"')).toEqual(['"'])
  })

  it('counts offsets in UTF-16 code units after an emoji', () => {
    const text = 'hi 😀 there'
    const words = wordsOf(text)
    expect(words).toEqual([{ start: 0, end: 2 }, { start: 3, end: 5 }, { start: 6, end: 11 }])
    expect(text.slice(words[1].start, words[1].end)).toBe('😀')
    expect(text.slice(words[2].start, words[2].end)).toBe('there')
  })

  it('treats an emoji with a joiner as one word', () => {
    expect(wordTexts('a 👨‍👩‍👧 b')).toEqual(['a', '👨‍👩‍👧', 'b'])
  })

  it('treats a line break as a space', () => {
    expect(wordTexts('first\nsecond\r\n\nthird')).toEqual(['first', 'second', 'third'])
  })
})

describe('tokensOf', () => {
  it('covers the text whole, in order, with no gap and no overlap', () => {
    for (const text of ['  lead, (mid) end. ', 'one', '\n\n', 'בוקר טוב, עולם!\nשורה']) {
      const tokens = tokensOf(text)
      expect(tokens.map((token) => text.slice(token.from, token.to)).join('')).toBe(text)
      tokens.forEach((token, i) => expect(token.from).toBe(i === 0 ? 0 : tokens[i - 1].to))
    }
  })

  it('gives a word piece the trimmed word and a space piece the word before it', () => {
    const text = 'a, b  c'
    const [a, s1, b, s2, c] = tokensOf(text)
    expect([a.type, a.from, a.to, a.start, a.end]).toEqual(['word', 0, 2, 0, 1]) // the comma is in the piece, outside the word
    expect([s1.type, s1.start, s1.end]).toEqual(['space', 0, 1])
    expect([b.type, b.start, b.end]).toEqual(['word', 3, 4])
    expect([s2.type, s2.start, s2.end]).toEqual(['space', 3, 4])
    expect([c.start, c.end]).toEqual([6, 7])
  })

  it('gives spaces before the first word that word, and a text with no word no owner', () => {
    const [lead, word] = tokensOf('  hi')
    expect([lead.type, lead.start, lead.end]).toEqual(['space', 2, 4])
    expect(word.type).toBe('word')
    expect(tokensOf(' \n ').every((token) => token.start === null && token.end === null)).toBe(true)
  })
})
