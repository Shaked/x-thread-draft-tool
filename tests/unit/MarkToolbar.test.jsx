import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import MarkToolbar, { MarkWordsButton } from '../../src/components/MarkToolbar.jsx'
import { kindsFor } from '../../src/utils/markKinds.js'

const TEXT_KINDS = kindsFor('text')
import SwatchPicker from '../../src/ui/SwatchPicker.jsx'
import { setMarkers } from '../../src/utils/customKinds.js'

afterEach(cleanup)

const mode = (over = {}) => ({ markMode: true, kind: 'hebrew', setKind: vi.fn(), leave: vi.fn(), ...over })

describe('MarkToolbar with markers of the account (#1148)', () => {
  afterEach(() => setMarkers([]))

  it('adds a swatch per marker on words, after the five, with its initials, the markers colour and its label in the hint', () => {
    setMarkers([
      { id: 'custom:11111111-1111-4111-8111-111111111111', label: 'needs a source', ask: 'Link it.', targets: ['text'] },
      { id: 'custom:22222222-2222-4222-8222-222222222222', label: 'Whole', ask: 'x', targets: ['post'] }
    ])
    const { container } = render(<MarkToolbar mode={mode({ kind: 'custom:11111111-1111-4111-8111-111111111111' })} />)
    expect(screen.getAllByRole('radio')).toHaveLength(TEXT_KINDS.length + 1)
    expect(screen.getByRole('radio', { name: 'needs a source' })).toBeChecked()
    const sample = [...container.querySelectorAll('.ui-swatch__sample')].at(-1)
    expect(sample).toHaveClass('ui-swatch__sample--custom')
    expect(sample).toHaveTextContent('NA')
    expect(screen.getByText('Tap words: needs a source')).toBeInTheDocument()
  })
})

describe('MarkToolbar', () => {
  it('draws nothing outside mark mode', () => {
    const { container } = render(<MarkToolbar mode={mode({ markMode: false })} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('has five colour radios named by their UI labels, in the order of the kinds, and the chosen one is checked', () => {
    render(<MarkToolbar mode={mode({ kind: 'shorter' })} />)
    const group = screen.getByRole('group', { name: 'Mark colour' })
    const radios = screen.getAllByRole('radio')
    expect(radios.map((radio) => radio.getAttribute('value'))).toEqual(TEXT_KINDS.map((kind) => kind.id))
    expect(radios.map((radio) => radio.closest('label').textContent.replace('Aa', ''))).toEqual(TEXT_KINDS.map((kind) => kind.label))
    expect(screen.getByRole('radio', { name: 'Make it shorter' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Fix the Hebrew' })).not.toBeChecked()
    expect(group).toContainElement(radios[0])
  })

  it('shows the underline sample of each kind, so colour is not the only signal', () => {
    const { container } = render(<MarkToolbar mode={mode()} />)
    const samples = [...container.querySelectorAll('.ui-swatch__sample')]
    expect(samples.map((sample) => sample.className.replace('ui-swatch__sample ui-swatch__sample--', ''))).toEqual(TEXT_KINDS.map((kind) => kind.id))
    expect(samples.every((sample) => sample.getAttribute('aria-hidden') === 'true' && sample.textContent === 'Aa')).toBe(true)
  })

  it('says what a tap does with the chosen colour, and a swatch asks to change it', () => {
    const setKind = vi.fn()
    const { rerender } = render(<MarkToolbar mode={mode({ setKind })} />)
    expect(screen.getByText('Tap words: Fix the Hebrew')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'My note' }))
    expect(setKind).toHaveBeenCalledWith('note')
    rerender(<MarkToolbar mode={mode({ kind: 'note', setKind })} />)
    expect(screen.getByText('Tap words: My note')).toBeInTheDocument()
  })

  it('says "Swipe or tap words" with the finger brush on, and "Tap words" with it off (brush plan 3.8)', () => {
    const { rerender } = render(<MarkToolbar mode={mode({ brush: true, kind: 'note' })} />)
    expect(screen.getByText('Swipe or tap words: My note')).toBeInTheDocument()
    expect(screen.queryByText(/^Tap words/)).toBeNull()
    rerender(<MarkToolbar mode={mode({ brush: false, kind: 'note' })} />)
    expect(screen.getByText('Tap words: My note')).toBeInTheDocument()
    expect(screen.queryByText(/Swipe/)).toBeNull()
  })

  it('says Edit in place of Done with the slim header (#1022)', () => {
    const leave = vi.fn()
    render(<MarkToolbar mode={mode({ leave })} slim />)
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it('has Done, which leaves mark mode', () => {
    const leave = vi.fn()
    render(<MarkToolbar mode={mode({ leave })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(leave).toHaveBeenCalledTimes(1)
  })
})

describe('SwatchPicker', () => {
  it('moves between swatches with native radios that share one name', () => {
    render(<SwatchPicker legend="Colour" value="a" onChange={() => {}} options={[{ value: 'hebrew', label: 'One' }, { value: 'voice', label: 'Two' }]} />)
    const [a, b] = screen.getAllByRole('radio')
    expect(a.name).toBe(b.name)
    expect(a.name).not.toBe('')
  })
})

describe('MarkWordsButton (docs/plans/draft-marks.md 3.1)', () => {
  it('is a text button that asks to enter mark mode', () => {
    const onClick = vi.fn()
    render(<MarkWordsButton onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: 'Mark words' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('says "Resolve the conflict first" and does nothing while the conflict banner is open', () => {
    const onClick = vi.fn()
    render(<MarkWordsButton onClick={onClick} conflict />)
    const button = screen.getByRole('button', { name: /Mark words/ })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('Resolve the conflict first')).toBeInTheDocument()
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('is disabled while a lock or unlock runs, and ignores clicks while the save runs', () => {
    const onClick = vi.fn()
    const { rerender } = render(<MarkWordsButton onClick={onClick} disabled />)
    expect(screen.getByRole('button', { name: 'Mark words' })).toBeDisabled()
    rerender(<MarkWordsButton onClick={onClick} loading />)
    expect(screen.getByRole('button')).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(screen.getByRole('button'))
    expect(onClick).not.toHaveBeenCalled()
  })
})
