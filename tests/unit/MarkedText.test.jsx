import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import MarkedText from '../../src/components/MarkedText.jsx'
import MarkView from '../../src/components/MarkView.jsx'
import { MarksContext } from '../../src/utils/marksContext.js'

afterEach(cleanup)

const draw = (text, marks) => render(<MarkedText text={text} marks={marks} />).container.querySelector('p')
const marksIn = (p) => [...p.querySelectorAll('mark')].map((mark) => ({ kind: mark.className.replace('mark mark--', ''), id: mark.dataset.mark, text: mark.textContent }))

describe('MarkedText', () => {
  it('draws the text with no mark as it is, one span per word and per run of spaces', () => {
    const p = draw('one two', [])
    expect(p.textContent).toBe('one two')
    expect(p.querySelector('mark')).toBeNull()
    expect([...p.querySelectorAll('span')].map((span) => [span.textContent, span.dataset.start, span.dataset.end])).toEqual([
      ['one', '0', '3'],
      [' ', '0', '3'],
      ['two', '4', '7']
    ])
  })

  it('draws a mark of each kind with its own class, so each kind has its own colour and underline', () => {
    const kinds = ['hebrew', 'voice', 'shorter', 'clearer', 'note']
    const text = 'aa bb cc dd ee'
    const marks = kinds.map((kind, i) => ({ id: `m${i}`, kind, start: i * 3, end: i * 3 + 2 }))
    const p = draw(text, marks)
    expect(marksIn(p)).toEqual(kinds.map((kind, i) => ({ kind, id: `m${i}`, text: text.slice(i * 3, i * 3 + 2) })))
    expect(p.textContent).toBe(text)
  })

  it('draws a mark of a marker of the account in the one markers colour, and leaves an unknown kind undrawn (#1148)', () => {
    const p = draw('aa bb cc', [{ id: 'm1', kind: 'custom:11111111-1111-4111-8111-111111111111', start: 0, end: 2 }, { id: 'm2', kind: 'bogus', start: 3, end: 5 }])
    expect(marksIn(p)).toEqual([{ kind: 'custom', id: 'm1', text: 'aa' }])
  })

  it('marks a range that covers several words and the spaces between them in one element', () => {
    const p = draw('one two three four', [{ id: 'a', kind: 'hebrew', start: 4, end: 13 }])
    expect(marksIn(p)).toEqual([{ kind: 'hebrew', id: 'a', text: 'two three' }])
  })

  it('cuts a word where a mark starts or ends inside it, and every piece keeps the offsets of its word', () => {
    const p = draw('abcdef gh', [{ id: 'a', kind: 'note', start: 2, end: 4 }])
    expect(marksIn(p)).toEqual([{ kind: 'note', id: 'a', text: 'cd' }])
    const pieces = [...p.querySelectorAll('span')].filter((span) => span.dataset.start === '0')
    expect(pieces.map((span) => span.textContent)).toEqual(['ab', 'cd', 'ef', ' '])
    expect(pieces.every((span) => span.dataset.end === '6')).toBe(true)
  })

  it('shows the mark that starts later where two marks overlap, and the earlier one on its own part', () => {
    const p = draw('one two three', [
      { id: 'early', kind: 'hebrew', start: 0, end: 7 },
      { id: 'late', kind: 'voice', start: 4, end: 13 }
    ])
    expect(marksIn(p)).toEqual([
      { kind: 'hebrew', id: 'early', text: 'one ' },
      { kind: 'voice', id: 'late', text: 'two three' }
    ])
  })

  it('shows the later mark in the list on a tie, even inside a larger one', () => {
    const p = draw('one two three', [
      { id: 'a', kind: 'hebrew', start: 4, end: 7 },
      { id: 'b', kind: 'clearer', start: 4, end: 7 }
    ])
    expect(marksIn(p)).toEqual([{ kind: 'clearer', id: 'b', text: 'two' }])
    const inner = draw('one two three', [
      { id: 'outer', kind: 'hebrew', start: 0, end: 13 },
      { id: 'inner', kind: 'shorter', start: 4, end: 7 }
    ])
    expect(marksIn(inner).map((mark) => mark.id)).toEqual(['outer', 'inner', 'outer'])
  })

  it('draws the shorter mark where two start at the same word, so a mark inside another always shows (onTop)', () => {
    const p = draw('one two three', [
      { id: 'short', kind: 'shorter', start: 4, end: 7 },
      { id: 'long', kind: 'hebrew', start: 4, end: 13 }
    ])
    expect(marksIn(p)).toEqual([
      { kind: 'shorter', id: 'short', text: 'two' },
      { kind: 'hebrew', id: 'long', text: ' three' }
    ])
  })

  it('draws the mark made later (created_at) on the same range, and one with no created_at as the newest', () => {
    const range = { start: 4, end: 7 }
    const older = draw('one two three', [
      { id: 'new', kind: 'voice', ...range, created_at: '2026-12-19T10:00:00.000Z' },
      { id: 'old', kind: 'hebrew', ...range, created_at: '2026-12-19T09:00:00.000Z' }
    ])
    expect(marksIn(older)).toEqual([{ kind: 'voice', id: 'new', text: 'two' }])
    const unsaved = draw('one two three', [
      { id: 'unsaved', kind: 'voice', ...range },
      { id: 'saved', kind: 'hebrew', ...range, created_at: '2026-12-19T09:00:00.000Z' }
    ])
    expect(marksIn(unsaved)).toEqual([{ kind: 'voice', id: 'unsaved', text: 'two' }])
  })

  it('ignores a mark that is empty, outside the text, of an unknown kind or has no whole offsets', () => {
    const p = draw('one two', [
      { id: 'a', kind: 'hebrew', start: 2, end: 2 },
      { id: 'b', kind: 'hebrew', start: 50, end: 60 },
      { id: 'c', kind: 'nope', start: 0, end: 3 },
      { id: 'd', kind: 'hebrew', start: 'x', end: 3 }
    ])
    expect(p.querySelector('mark')).toBeNull()
    expect(p.textContent).toBe('one two')
  })

  it('cuts a mark that runs past the end of the text at the end', () => {
    expect(marksIn(draw('one two', [{ id: 'a', kind: 'hebrew', start: 4, end: 99 }]))).toEqual([{ kind: 'hebrew', id: 'a', text: 'two' }])
  })

  it('keeps the offsets right after an emoji', () => {
    const p = draw('hi 😀 there', [{ id: 'a', kind: 'shorter', start: 6, end: 11 }])
    expect(marksIn(p)).toEqual([{ kind: 'shorter', id: 'a', text: 'there' }])
    expect(p.querySelector('mark span').dataset.start).toBe('6')
  })

  it('uses the editor direction rule: a Hebrew post that starts with an English word is right to left, not auto', () => {
    expect(draw('GitHub הוא כלי', []).getAttribute('dir')).toBe('rtl')
    cleanup()
    expect(draw('Plain English', []).getAttribute('dir')).toBe('ltr')
    cleanup()
    expect(draw('', []).getAttribute('dir')).toBe('ltr')
  })

  it('draws an empty text and a text of spaces without a tap target', () => {
    expect(draw('', []).textContent).toBe('')
    cleanup()
    const p = draw('  \n ', [])
    expect(p.textContent).toBe('  \n ')
    expect(p.querySelector('[data-start]')).toBeNull()
  })

  it('has the brush class only with `brush`, and takes no `preview` prop: the preview comes in `marks`', () => {
    expect(draw('one two', []).className).toBe('marked-text')
    cleanup()
    expect(render(<MarkedText text="one two" marks={[]} brush />).container.querySelector('p').className).toBe('marked-text marked-text--brush')
    cleanup()
    const p = render(<MarkedText text="one two" marks={[]} preview={{ start: 0, end: 3, kind: 'hebrew' }} />).container.querySelector('p')
    expect(p.querySelector('mark')).toBeNull()
  })

  it('has no textarea and no input: the text is read only', () => {
    const { container } = render(<MarkedText text="one" marks={[]} />)
    expect(container.querySelector('textarea, input, [contenteditable]')).toBeNull()
  })
})

describe('MarkView', () => {
  const posts = [{ id: 'p1', text: 'first post' }, { id: 'p2', text: 'שני' }, { id: 'p3', text: '' }]

  it('shows each post as a read-only card with its number and its text, and no editor control', () => {
    const { container } = render(<MarkView posts={posts} />)
    expect([...container.querySelectorAll('.mark-view__number')].map((n) => n.textContent)).toEqual(['1/3', '2/3', '3/3'])
    expect([...container.querySelectorAll('.marked-text')].map((p) => p.textContent)).toEqual(['first post', 'שני', ''])
    expect(container.querySelectorAll('li')).toHaveLength(3)
    expect(container.querySelector('textarea, input, [contenteditable], [draggable], img')).toBeNull()
  })

  it('draws each mark on its own post only, and only the marks found in the text', () => {
    const marks = [
      { id: 'a', post_id: 'p1', kind: 'hebrew', start: 0, end: 5, status: 'ok' },
      { id: 'stale', post_id: 'p1', kind: 'shorter', start: 6, end: 10, status: 'stale' },
      { id: 'b', post_id: 'p2', kind: 'note', start: 0, end: 3, status: 'moved' },
      { id: 'gone', post_id: 'removed', kind: 'voice', start: 0, end: 3, status: 'gone' }
    ]
    const { container } = render(
      <MarksContext.Provider value={{ marks }}>
        <MarkView posts={posts} kind="hebrew" />
      </MarksContext.Provider>
    )
    const drawn = [...container.querySelectorAll('.marked-text')].map((p) => [...p.querySelectorAll('mark')].map((mark) => mark.dataset.mark))
    expect(drawn).toEqual([['a'], ['b'], []])
  })
})
