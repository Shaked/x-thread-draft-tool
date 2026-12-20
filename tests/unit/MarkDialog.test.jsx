// The mark dialog (docs/plans/draft-marks.md 3.6): focus, the order of the actions, the note rule, Enter saves, what a 404 does, and (Task 6)
// the word buttons, a mark a poll drops while the dialog is open, and Cancel while a new note is being saved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import MarkDialog from '../../src/components/MarkDialog.jsx'
import MarkView from '../../src/components/MarkView.jsx'
import { MarksProvider } from '../../src/utils/marksContext.js'
import { ToastProvider, useToast } from '../../src/ui/Toast.jsx'
import { marksApi } from '../../src/utils/api'

vi.mock('../../src/utils/api', () => ({
  marksApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), resolve: vi.fn() }
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const actionLabels = () => [...document.querySelectorAll('.ui-dialog__actions button')].map((button) => button.textContent)

function open(props = {}) {
  const onSave = vi.fn(async () => {})
  const onRemove = vi.fn(async () => {})
  const onRemoveWord = vi.fn(async () => {})
  const onClose = vi.fn()
  const mark = { quote: 'שלום עולם', kind: 'note', note: '', ...props.mark }
  render(
    <MarkDialog
      mark={mark}
      saved={props.saved ?? false}
      text={props.text}
      word={props.word}
      atLimit={props.atLimit}
      onSave={onSave}
      onRemove={onRemove}
      onRemoveWord={onRemoveWord}
      onClose={onClose}
    />
  )
  return { onSave, onRemove, onRemoveWord, onClose }
}

describe('MarkDialog', () => {
  it('a new note mark: the note field has the focus, there is no Remove, and Save waits for a note', () => {
    const { onSave } = open()
    expect(screen.getByRole('dialog', { name: 'Mark' })).toBeInTheDocument()
    const note = screen.getByLabelText('Note')
    expect(document.activeElement).toBe(note)
    expect(note).toHaveAttribute('maxlength', '1000')
    expect(note).toHaveAttribute('dir', 'auto')
    expect(actionLabels()).toEqual(['Cancel', 'Save'])
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('Write a note first')).toBeInTheDocument()
    fireEvent.click(save)
    fireEvent.submit(note.closest('form'))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows the quote above the note, then the colours with the chosen label', () => {
    open({ mark: { quote: 'מילה', kind: 'voice' } })
    const quote = document.querySelector('blockquote')
    expect(quote).toHaveTextContent('מילה')
    expect(quote).toHaveAttribute('dir', 'auto')
    const order = [quote, screen.getByLabelText('Note'), screen.getByRole('group', { name: 'Mark colour' })]
    for (let i = 1; i < order.length; i += 1) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Rephrase like me' })).toBeChecked()
    expect(document.querySelector('.mark-dialog__kind')).toHaveTextContent('Rephrase like me')
    fireEvent.click(screen.getByRole('radio', { name: 'Make it clearer' }))
    expect(document.querySelector('.mark-dialog__kind')).toHaveTextContent('Make it clearer')
  })

  it('Enter in the note saves: the form is submitted with the kind and the trimmed note', async () => {
    const { onSave } = open()
    const note = screen.getByLabelText('Note')
    fireEvent.change(note, { target: { value: '  לנסח אחרת  ' } })
    expect(screen.queryByText('Write a note first')).toBeNull()
    await act(async () => {
      fireEvent.submit(note.closest('form'))
    })
    expect(onSave).toHaveBeenCalledWith({ kind: 'note', note: 'לנסח אחרת' })
  })

  it('a note of spaces only still needs a note; another colour needs none', async () => {
    const { onSave } = open()
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: '   ' } })
    expect(screen.getByText('Write a note first')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Fix the Hebrew' }))
    expect(screen.queryByText('Write a note first')).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSave).toHaveBeenCalledWith({ kind: 'hebrew', note: '' })
  })

  it('an existing mark: Save has the focus (the keyboard stays closed), and the actions are Remove mark, Cancel, Save', async () => {
    const { onRemove } = open({ saved: true, mark: { kind: 'hebrew', note: 'old' } })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save' }))
    expect(actionLabels()).toEqual(['Remove mark', 'Cancel', 'Save'])
    expect(screen.getByRole('button', { name: 'Remove mark' }).className).toContain('ui-button--danger-quiet')
    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('ui-button--primary')
    expect(screen.getByLabelText('Note')).toHaveValue('old')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove mark' }))
    })
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('Cancel and Escape close without saving', () => {
    const { onSave, onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('MarkDialog word buttons', () => {
  const POST = 'אחת, שתיים שלוש ארבע'
  const at = (quote) => ({ start: POST.indexOf(quote), end: POST.indexOf(quote) + quote.length, quote })
  const before = () => screen.getByRole('button', { name: 'Add word before' })
  const after = () => screen.getByRole('button', { name: 'Add word after' })

  it('shows "Add word before" and "Add word after" in one row under the colours, secondary and small', () => {
    open({ text: POST, saved: true, mark: { kind: 'hebrew', ...at('שתיים') } })
    expect(before().parentElement).toBe(after().parentElement)
    for (const button of [before(), after()]) {
      expect(button.className).toContain('ui-button--secondary')
      expect(button.className).toContain('ui-button--sm')
      expect(button).not.toHaveAttribute('aria-disabled')
    }
    const colours = screen.getByRole('group', { name: 'Mark colour' })
    expect(colours.compareDocumentPosition(before()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('grows the mark by one word on each side, with the text between; Save sends the new range and quote', async () => {
    const { onSave } = open({ text: POST, saved: true, mark: { kind: 'hebrew', ...at('שתיים') } })
    fireEvent.click(after())
    expect(document.querySelector('blockquote')).toHaveTextContent('שתיים שלוש')
    fireEvent.click(before())
    expect(document.querySelector('blockquote')).toHaveTextContent('אחת, שתיים שלוש')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSave).toHaveBeenCalledWith({ kind: 'hebrew', note: '', ...at('אחת, שתיים שלוש') })
  })

  it('is disabled at the start and the end of the post, with the reason', () => {
    open({ text: POST, saved: true, mark: { kind: 'hebrew', ...at('אחת') } })
    expect(before()).toHaveAttribute('aria-disabled', 'true')
    expect(before()).toHaveAccessibleDescription('Start of the post')
    expect(after()).not.toHaveAttribute('aria-disabled')
    fireEvent.click(after())
    fireEvent.click(after())
    fireEvent.click(after())
    expect(document.querySelector('blockquote')).toHaveTextContent(POST)
    expect(after()).toHaveAttribute('aria-disabled', 'true')
    expect(after()).toHaveAccessibleDescription('End of the post')
  })

  it('a mark that starts or ends inside a word (edit mode) first takes the rest of that word', async () => {
    const { onSave } = open({ text: POST, saved: true, mark: { kind: 'note', note: 'x', start: 7, end: 9, quote: POST.slice(7, 9) } })
    fireEvent.click(before())
    fireEvent.click(after())
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSave).toHaveBeenCalledWith({ kind: 'note', note: 'x', ...at('שתיים') })
  })

  it('does not grow past the 1000-character limit', () => {
    const long = `${'א'.repeat(998)} בב`
    open({ text: long, saved: true, mark: { kind: 'hebrew', start: 0, end: 998, quote: 'א'.repeat(998) } })
    expect(after()).toHaveAttribute('aria-disabled', 'true')
    expect(after()).toHaveAccessibleDescription('At the length limit')
  })

  it('a live update that moves the mark (text added before it) sends no range: only a word button does', async () => {
    const onSave = vi.fn(async () => {})
    const props = { saved: true, onSave, onRemove: vi.fn(), onClose: vi.fn() }
    const before = { quote: 'bbb', kind: 'hebrew', note: '', start: 4, end: 7 }
    const { rerender } = render(<MarkDialog {...props} mark={before} text="aaa bbb ccc" />)
    rerender(<MarkDialog {...props} mark={{ ...before, start: 7, end: 10 }} text="XX aaa bbb ccc" />)
    expect(document.querySelector('blockquote')).toHaveTextContent('bbb')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSave).toHaveBeenLastCalledWith({ kind: 'hebrew', note: '' })
    // A word button grows from where the mark is now; a later move starts the buttons again from the new place.
    fireEvent.click(screen.getByRole('button', { name: 'Add word after' }))
    expect(document.querySelector('blockquote')).toHaveTextContent('bbb ccc')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSave).toHaveBeenLastCalledWith({ kind: 'hebrew', note: '', start: 7, end: 14, quote: 'bbb ccc' })
    rerender(<MarkDialog {...props} mark={{ ...before, start: 8, end: 11 }} text="XXX aaa bbb ccc" />)
    expect(document.querySelector('blockquote')).toHaveTextContent('bbb')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSave).toHaveBeenLastCalledWith({ kind: 'hebrew', note: '' })
  })

  it('Save without a change of range sends no range; without the post text there are no word buttons', async () => {
    const { onSave } = open({ text: POST, saved: true, mark: { kind: 'hebrew', ...at('שתיים') } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(onSave).toHaveBeenCalledWith({ kind: 'hebrew', note: '' })
    cleanup()
    open({ saved: true, mark: { kind: 'hebrew', ...at('שתיים') } })
    expect(screen.queryByRole('button', { name: 'Add word before' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add word after' })).toBeNull()
  })
})

// The dialog inside mark mode, with the real marks store and toasts: what Save, Cancel and Remove send, and the 404 toast.
const TEXT = 'אחת שתיים שלוש'
const posts = [{ id: 'p1', text: TEXT }]
const saved = { id: 'm1', post_id: 'p1', kind: 'hebrew', start: 4, end: 9, quote: 'שתיים', note: '', status: 'ok', created_at: 't', updated_at: 't' }

function Screen({ kind }) {
  const toast = useToast()
  return (
    <MarksProvider draftId="d1" enabled posts={posts} flush={async () => true} toast={toast}>
      <MarkView posts={posts} kind={kind} />
    </MarksProvider>
  )
}

async function showMarkMode(kind, marks = [saved]) {
  marksApi.list.mockResolvedValue({ changed: true, marks, etag: '"1.a"' })
  render(
    <ToastProvider>
      <Screen kind={kind} />
    </ToastProvider>
  )
  await waitFor(() => expect(marksApi.list).toHaveBeenCalled())
  if (marks.length > 0) await waitFor(() => expect(document.querySelector('mark')).not.toBeNull())
}
const wordSpan = (text) => [...document.querySelectorAll('.marked-text [data-start]')].find((span) => span.textContent === text)

describe('MarkDialog in mark mode', () => {
  beforeEach(() => {
    marksApi.list.mockReset()
  })

  it('a 404 on Save says the mark was already cleared, closes the dialog and drops the mark', async () => {
    await showMarkMode('hebrew')
    fireEvent.click(wordSpan('שתיים'))
    await screen.findByRole('dialog', { name: 'Mark' })
    marksApi.update.mockRejectedValue(Object.assign(new Error('This mark was already cleared.'), { status: 404 }))
    marksApi.list.mockResolvedValue({ changed: true, marks: [], etag: '"1.b"' })
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'a note' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { note: 'a note' })
    expect(await screen.findByText('This mark was already cleared.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.querySelector('mark')).toBeNull()
  })

  it('Save of an existing mark sends only what changed', async () => {
    await showMarkMode('hebrew')
    fireEvent.click(wordSpan('שתיים'))
    await screen.findByRole('dialog', { name: 'Mark' })
    marksApi.update.mockResolvedValue({ ...saved, kind: 'clearer' })
    fireEvent.click(screen.getByRole('radio', { name: 'Make it clearer' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { kind: 'clearer' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.querySelector('mark').className).toBe('mark mark--clearer')
  })

  it('Remove clears the saved mark with the resolve route and says "Mark removed"', async () => {
    await showMarkMode('hebrew')
    fireEvent.click(wordSpan('שתיים'))
    await screen.findByRole('dialog', { name: 'Mark' })
    marksApi.resolve.mockResolvedValue({ cleared: ['m1'], not_found: [], open: 0 })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove mark' }))
    })
    expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['m1'])
    expect(await screen.findByText('Mark removed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('mark')).toBeNull()
  })

  it('a Note tap opens the dialog on the word with nothing sent; Save creates the mark with its note, Cancel leaves none', async () => {
    await showMarkMode('note', [])
    fireEvent.click(wordSpan('אחת'))
    await screen.findByRole('dialog', { name: 'Mark' })
    expect(document.activeElement).toBe(screen.getByLabelText('Note'))
    expect(document.querySelector('blockquote')).toHaveTextContent('אחת')
    expect(marksApi.create).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('mark')).toBeNull()
    expect(marksApi.create).not.toHaveBeenCalled()

    fireEvent.click(wordSpan('אחת'))
    await screen.findByRole('dialog', { name: 'Mark' })
    marksApi.create.mockResolvedValue({ ...saved, id: 'm2', kind: 'note', start: 0, end: 3, quote: 'אחת', note: 'הערה' })
    const note = screen.getByLabelText('Note')
    fireEvent.change(note, { target: { value: 'הערה' } })
    await act(async () => {
      fireEvent.submit(note.closest('form'))
    })
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start: 0, end: 3, quote: 'אחת', kind: 'note', note: 'הערה' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.querySelector('mark[data-mark="m2"]')).toHaveTextContent('אחת')
  })

  it('a failed Save of a new note keeps the dialog open with the note, and shows the toast', async () => {
    await showMarkMode('note', [])
    fireEvent.click(wordSpan('שלוש'))
    await screen.findByRole('dialog', { name: 'Mark' })
    marksApi.create.mockRejectedValue(Object.assign(new Error('HTTP 500'), { status: 500 }))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'הערה' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(await screen.findByText('Mark not saved. Check your connection.')).toBeInTheDocument()
    expect(screen.getByLabelText('Note')).toHaveValue('הערה')
    expect(document.querySelector('mark')).toBeNull()
  })

  it('the word buttons grow a saved mark: Save sends the range with the quote, and the screen draws it', async () => {
    await showMarkMode('hebrew')
    fireEvent.click(wordSpan('שתיים'))
    await screen.findByRole('dialog', { name: 'Mark' })
    marksApi.update.mockImplementation(async (_draft, id, patch) => ({ ...saved, ...patch, id, updated_at: 't2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add word after' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { start: 4, end: 14, quote: 'שתיים שלוש' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.querySelector('mark[data-mark="m1"]')).toHaveTextContent('שתיים שלוש')
  })

  it('the word buttons grow a new note mark before Save creates it', async () => {
    await showMarkMode('note', [])
    fireEvent.click(wordSpan('אחת'))
    await screen.findByRole('dialog', { name: 'Mark' })
    expect(screen.getByRole('button', { name: 'Add word before' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Add word after' }))
    marksApi.create.mockResolvedValue({ ...saved, id: 'm3', kind: 'note', start: 0, end: 9, quote: 'אחת שתיים', note: 'n' })
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'n' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start: 0, end: 9, quote: 'אחת שתיים', kind: 'note', note: 'n' })
  })

  it('a mark a poll drops while the dialog is open keeps the dialog and the typed note; Save then says it was cleared', async () => {
    await showMarkMode('hebrew')
    fireEvent.click(wordSpan('שתיים'))
    await screen.findByRole('dialog', { name: 'Mark' })
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'עדיין כאן' } })
    // An AI app clears the mark; the next check (here: the page becomes visible again) brings the list without it.
    marksApi.list.mockResolvedValue({ changed: true, marks: [], etag: '"1.b"' })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(document.querySelector('mark')).toBeNull())
    expect(screen.getByRole('dialog', { name: 'Mark' })).toBeInTheDocument()
    expect(screen.getByLabelText('Note')).toHaveValue('עדיין כאן')
    marksApi.update.mockRejectedValue(Object.assign(new Error('This mark was already cleared.'), { status: 404 }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(await screen.findByText('This mark was already cleared.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Cancel while a new note is being saved leaves no mark: the mark the server made is cleared at once', async () => {
    await showMarkMode('note', [])
    fireEvent.click(wordSpan('שלוש'))
    await screen.findByRole('dialog', { name: 'Mark' })
    let answer
    marksApi.create.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    marksApi.resolve.mockResolvedValue({ cleared: ['m4'], not_found: [], open: 0 })
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'הערה' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    // Save first waits for the editor's pending save (Task 7), then sends the POST: Cancel comes while the POST is on the way.
    await act(async () => {})
    expect(marksApi.create).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => answer({ ...saved, id: 'm4', kind: 'note', start: 10, end: 14, quote: 'שלוש', note: 'הערה' }))
    expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['m4'])
    expect(document.querySelector('mark')).toBeNull()
    expect(screen.queryByText('Mark removed')).toBeNull()
  })
})

// Remove word (docs/plans/draft-marks-brush.md 3.7, Task 4): shown for a mark a tap on a word opened, with the brush on.
describe('MarkDialog "Remove word"', () => {
  const TEXT_4 = 'one two three four five'
  const spot = (quote) => ({ start: TEXT_4.indexOf(quote), end: TEXT_4.indexOf(quote) + quote.length })
  const marked = { kind: 'hebrew', note: '', ...spot('one two three four'), quote: 'one two three four' }
  const removeWord = () => screen.getByRole('button', { name: 'Remove word: three' })

  it('shows for a saved mark of several words that a tap on a word opened, as a secondary button named with the word', () => {
    open({ saved: true, text: TEXT_4, mark: marked, word: spot('three') })
    const button = screen.getByRole('button', { name: 'Remove word: three' })
    expect(button).toHaveTextContent('Remove word')
    expect(button.className).toContain('ui-button--secondary')
    expect(button.className).not.toContain('danger')
    expect(button).not.toHaveAttribute('aria-disabled')
  })

  it('a mark that starts inside the tapped word (edit mode) names the part it holds: "Remove word: wo"', () => {
    open({ saved: true, text: TEXT_4, mark: { kind: 'hebrew', note: '', start: 5, end: 18, quote: 'wo three four' }, word: spot('two') })
    expect(screen.getByRole('button', { name: 'Remove word: wo' })).toHaveTextContent('Remove word')
    expect(document.querySelector('blockquote strong')).toHaveTextContent('wo')
    expect(document.querySelector('blockquote').textContent).toBe('wo three four')
  })

  it('the actions are Remove mark, Remove word, Cancel, Save', () => {
    open({ saved: true, text: TEXT_4, mark: marked, word: spot('three') })
    expect(actionLabels()).toEqual(['Remove mark', 'Remove word', 'Cancel', 'Save'])
  })

  it('does not show with no tapped word (a list row), for a new mark, for a mark of one word, or with no text', () => {
    open({ saved: true, text: TEXT_4, mark: marked })
    expect(actionLabels()).toEqual(['Remove mark', 'Cancel', 'Save'])
    cleanup()
    open({ saved: false, text: TEXT_4, mark: marked, word: spot('three') })
    expect(actionLabels()).toEqual(['Cancel', 'Save'])
    cleanup()
    open({ saved: true, text: TEXT_4, mark: { ...marked, ...spot('three'), quote: 'three' }, word: spot('three') })
    expect(actionLabels()).toEqual(['Remove mark', 'Cancel', 'Save'])
    cleanup()
    open({ saved: true, mark: marked, word: spot('three') })
    expect(actionLabels()).toEqual(['Remove mark', 'Cancel', 'Save'])
  })

  it('shows the tapped word in bold in the quote, and without a tapped word the quote is plain', () => {
    open({ saved: true, text: TEXT_4, mark: marked, word: spot('three') })
    const quote = document.querySelector('blockquote')
    expect(quote).toHaveTextContent('one two three four')
    expect(quote.querySelectorAll('strong')).toHaveLength(1)
    expect(quote.querySelector('strong')).toHaveTextContent('three')
    cleanup()
    open({ saved: true, text: TEXT_4, mark: marked })
    expect(document.querySelector('blockquote strong')).toBeNull()
  })

  it('a tapped word far into a long quote: the quote starts after "… ", a word start at most 24 units before the word, and the bold word is there', () => {
    const long = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima'
    const juliet = { start: long.indexOf('juliet'), end: long.indexOf('juliet') + 6 }
    open({ saved: true, text: long, mark: { kind: 'hebrew', note: '', start: 0, end: long.length, quote: long }, word: juliet })
    const quote = document.querySelector('blockquote')
    expect(quote.textContent).toBe('… golf hotel india juliet kilo lima')
    expect(quote.querySelector('strong')).toHaveTextContent('juliet')
    expect(screen.getByRole('button', { name: 'Remove word: juliet' })).toBeInTheDocument()
  })

  it('a quote with the tapped word near its start has no "… "', () => {
    open({ saved: true, text: TEXT_4, mark: marked, word: spot('two') })
    expect(document.querySelector('blockquote').textContent).toBe('one two three four')
  })

  it('is disabled with "Write a note first" for My note with an empty note, like Save, and works once a note is written', async () => {
    const { onRemoveWord } = open({ saved: true, text: TEXT_4, mark: { ...marked, kind: 'note' }, word: spot('three') })
    expect(removeWord()).toHaveAttribute('aria-disabled', 'true')
    expect(removeWord()).toHaveAccessibleDescription('Write a note first')
    fireEvent.click(removeWord())
    expect(onRemoveWord).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: '  fix  ' } })
    await act(async () => {
      fireEvent.click(removeWord())
    })
    expect(onRemoveWord).toHaveBeenCalledWith({ kind: 'note', note: 'fix', removal: { type: 'split', left: spot('one two'), right: spot('four') } })
  })

  it('sends the colour and the note the dialog holds, and a trim for an end word', async () => {
    const { onRemoveWord } = open({ saved: true, text: TEXT_4, mark: marked, word: spot('one') })
    fireEvent.click(screen.getByRole('radio', { name: 'Make it clearer' }))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'shorter please' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove word: one' }))
    })
    expect(onRemoveWord).toHaveBeenCalledWith({ kind: 'clearer', note: 'shorter please', removal: { type: 'trim', ...spot('two three four') } })
  })

  it('takes the word out of the range the word buttons grew', async () => {
    const { onRemoveWord } = open({ saved: true, text: TEXT_4, mark: { ...marked, ...spot('three four'), quote: 'three four' }, word: spot('three') })
    fireEvent.click(screen.getByRole('button', { name: 'Add word before' }))
    expect(document.querySelector('blockquote')).toHaveTextContent('two three four')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove word: three' }))
    })
    expect(onRemoveWord).toHaveBeenCalledWith({ kind: 'hebrew', note: '', removal: { type: 'split', left: spot('two'), right: spot('four') } })
  })

  it('at 100 marks a middle word cannot be removed ("At the limit of 100 marks"), an end word still can', () => {
    open({ saved: true, text: TEXT_4, mark: marked, word: spot('three'), atLimit: true })
    expect(removeWord()).toHaveAttribute('aria-disabled', 'true')
    expect(removeWord()).toHaveAccessibleDescription('At the limit of 100 marks')
    cleanup()
    open({ saved: true, text: TEXT_4, mark: marked, word: spot('four'), atLimit: true })
    expect(screen.getByRole('button', { name: 'Remove word: four' })).not.toHaveAttribute('aria-disabled')
  })
})

// The dialog inside mark mode with the brush on: the writes of "Remove word", with the real marks store.
describe('Remove word in mark mode', () => {
  const BODY = 'one two three four five'
  const bodyPosts = [{ id: 'p1', text: BODY }]
  const wide = { id: 'm1', post_id: 'p1', kind: 'hebrew', start: 0, end: 18, quote: 'one two three four', note: '', status: 'ok', created_at: 't', updated_at: 't' }
  const right = { ...wide, id: 'm2', start: 14, end: 18, quote: 'four', created_at: 't2', updated_at: 't2' }
  const offline = Object.assign(new Error('offline'), { status: 0 })
  const cleared = (ids) => ({ cleared: ids, not_found: [], open: 0 })
  const span = (text) => [...document.querySelectorAll('.marked-text [data-start]')].find((el) => el.textContent === text)

  function Brushed({ brush = true, kind = 'hebrew', posts: shown = bodyPosts }) {
    const toast = useToast()
    return (
      <MarksProvider draftId="d1" enabled posts={shown} flush={async () => true} toast={toast}>
        <MarkView posts={shown} kind={kind} brush={brush} />
      </MarksProvider>
    )
  }
  async function show(marks = [wide], props = {}) {
    marksApi.list.mockReset()
    marksApi.list.mockResolvedValue({ changed: true, marks, etag: '"1.a"' })
    render(
      <ToastProvider>
        <Brushed {...props} />
      </ToastProvider>
    )
    await waitFor(() => expect(document.querySelector('mark')).not.toBeNull())
  }
  async function tap(word) {
    fireEvent.click(span(word))
    await screen.findByRole('dialog', { name: 'Mark' })
  }
  const click = async (name) =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name }))
    })
  const markTexts = () => [...document.querySelectorAll('mark')].map((el) => `${el.dataset.mark}:${el.textContent}`)

  it('a tap on a word of a mark with the brush on offers "Remove word: <the word>"; the bold word is that one', async () => {
    await show()
    await tap('three')
    expect(screen.getByRole('button', { name: 'Remove word: three' })).toBeInTheDocument()
    expect(document.querySelector('blockquote strong')).toHaveTextContent('three')
    expect(actionLabels()).toEqual(['Remove mark', 'Remove word', 'Cancel', 'Save'])
  })

  it('with the brush off there is no "Remove word" and no bold word, and a row of the marks list offers none either', async () => {
    await show([wide], { brush: false })
    await tap('three')
    expect(actionLabels()).toEqual(['Remove mark', 'Cancel', 'Save'])
    expect(document.querySelector('blockquote strong')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    cleanup()
    await show()
    fireEvent.click(screen.getByRole('button', { name: /one two three four/ }))
    await screen.findByRole('dialog', { name: 'Mark' })
    expect(actionLabels()).toEqual(['Remove mark', 'Cancel', 'Save'])
    expect(document.querySelector('blockquote strong')).toBeNull()
  })

  it('a mark of one word has no "Remove word"', async () => {
    await show([{ ...wide, start: 8, end: 13, quote: 'three' }])
    await tap('three')
    expect(actionLabels()).toEqual(['Remove mark', 'Cancel', 'Save'])
  })

  it('the first or the last word: one PATCH with start, end and quote, then "Word removed" and the dialog closes', async () => {
    await show()
    await tap('one')
    marksApi.update.mockImplementation(async (_draft, id, patch) => ({ ...wide, ...patch, id, updated_at: 't3' }))
    await click('Remove word: one')
    expect(marksApi.update).toHaveBeenCalledTimes(1)
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { start: 4, end: 18, quote: 'two three four' })
    expect(marksApi.create).not.toHaveBeenCalled()
    expect(marksApi.resolve).not.toHaveBeenCalled()
    expect(await screen.findByText('Word removed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(markTexts()).toEqual(['m1:two three four']))
    // The other end.
    await tap('four')
    await click('Remove word: four')
    expect(marksApi.update).toHaveBeenLastCalledWith('d1', 'm1', { start: 4, end: 13, quote: 'two three' })
    await waitFor(() => expect(markTexts()).toEqual(['m1:two three']))
  })

  it('a trim also sends the colour and the note that were changed in the dialog', async () => {
    await show()
    await tap('one')
    marksApi.update.mockImplementation(async (_draft, id, patch) => ({ ...wide, ...patch, id }))
    fireEvent.click(screen.getByRole('radio', { name: 'Make it clearer' }))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'tighten' } })
    await click('Remove word: one')
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { kind: 'clearer', note: 'tighten', start: 4, end: 18, quote: 'two three four' })
  })

  it('a middle word: the POST of the right part first, then the PATCH of the left part, both with the kind and the note', async () => {
    const order = []
    const note = { ...wide, kind: 'note', note: 'fix this' }
    await show([note])
    await tap('three')
    marksApi.create.mockImplementation(async () => (order.push('POST'), { ...right, kind: 'note', note: 'fix this' }))
    marksApi.update.mockImplementation(async (_draft, id, patch) => (order.push('PATCH'), { ...note, ...patch, id }))
    await click('Remove word: three')
    expect(order).toEqual(['POST', 'PATCH'])
    expect(marksApi.create).toHaveBeenCalledTimes(1)
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start: 14, end: 18, quote: 'four', kind: 'note', note: 'fix this' })
    expect(marksApi.update).toHaveBeenCalledTimes(1)
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { start: 0, end: 7, quote: 'one two' })
    expect(marksApi.resolve).not.toHaveBeenCalled()
    expect(await screen.findByText('Word removed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(markTexts()).toEqual(['m1:one two', 'm2:four']))
    expect([...document.querySelectorAll('mark')].map((el) => el.className)).toEqual(['mark mark--note', 'mark mark--note'])
  })

  it('a split sends the changed colour to both parts', async () => {
    await show()
    await tap('three')
    marksApi.create.mockResolvedValue({ ...right, kind: 'voice' })
    marksApi.update.mockImplementation(async (_draft, id, patch) => ({ ...wide, ...patch, id }))
    fireEvent.click(screen.getByRole('radio', { name: 'Rephrase like me' }))
    await click('Remove word: three')
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start: 14, end: 18, quote: 'four', kind: 'voice', note: '' })
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { kind: 'voice', start: 0, end: 7, quote: 'one two' })
  })

  it('a refused POST (100 marks on the server) sends no PATCH, changes nothing and keeps the dialog', async () => {
    await show()
    await tap('three')
    marksApi.create.mockRejectedValue(Object.assign(new Error('x'), { status: 409, code: 'too_many', message: 'This draft has 100 marks. Clear some first.' }))
    await click('Remove word: three')
    expect(marksApi.update).not.toHaveBeenCalled()
    expect(marksApi.resolve).not.toHaveBeenCalled()
    expect(await screen.findByText('This draft has 100 marks. Clear some first.')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Mark' })).toBeInTheDocument()
    expect(markTexts()).toEqual(['m1:one two three four'])
  })

  it('a stale_text answer to the split’s POST shows the server’s words, not "Select the text again"', async () => {
    await show()
    await tap('three')
    marksApi.create.mockRejectedValue(Object.assign(new Error('x'), { status: 409, code: 'stale_text', message: 'The post text changed. Save, then mark again.' }))
    await click('Remove word: three')
    expect(await screen.findByText('The post text changed. Save, then mark again.')).toBeInTheDocument()
    expect(screen.queryByText('The post changed. Select the text again.')).toBeNull()
    expect(marksApi.update).not.toHaveBeenCalled()
  })

  it('a failed PATCH clears the new right part at once and shows only the PATCH’s toast; it is not on the screen afterwards, also when the reload answers before the resolve', async () => {
    await show()
    await tap('three')
    marksApi.create.mockResolvedValue(right)
    marksApi.update.mockRejectedValue(offline)
    // The failure's reload answers at once with the server's state (it still holds the right part); the resolve answers later.
    marksApi.list.mockResolvedValue({ changed: true, marks: [wide, right], etag: '"1.b"' })
    let answer
    marksApi.resolve.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    await click('Remove word: three')
    await waitFor(() => expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['m2']))
    await waitFor(() => expect(document.querySelector('mark[data-mark="m2"]')).not.toBeNull())
    await act(async () => answer(cleared(['m2'])))
    await waitFor(() => expect(document.querySelector('mark[data-mark="m2"]')).toBeNull())
    expect(markTexts()).toEqual(['m1:one two three four'])
    expect(screen.getAllByText('Mark not saved. Check your connection.')).toHaveLength(1)
    expect(screen.queryByText('Word removed')).toBeNull()
    expect(marksApi.resolve).toHaveBeenCalledTimes(1)
  })

  it('a failed PATCH whose reload answers after the resolve: the right part stays off the screen', async () => {
    await show()
    await tap('three')
    marksApi.create.mockResolvedValue(right)
    marksApi.update.mockRejectedValue(offline)
    marksApi.resolve.mockResolvedValue(cleared(['m2']))
    // The failure's reload was read before the resolve (the server still held the right part) but answers after it.
    let late
    marksApi.list.mockImplementation(() => new Promise((resolve) => (late = resolve)))
    await click('Remove word: three')
    await waitFor(() => expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['m2']))
    await waitFor(() => expect(late).toBeDefined())
    await waitFor(() => expect(document.querySelector('mark[data-mark="m2"]')).toBeNull())
    await act(async () => late({ changed: true, marks: [wide, right], etag: '"1.b"' }))
    expect(document.querySelector('mark[data-mark="m2"]')).toBeNull()
    expect(markTexts()).toEqual(['m1:one two three four'])
  })

  it('a failed PATCH whose resolve also fails: both parts show, as the server holds them (R7)', async () => {
    await show()
    await tap('three')
    marksApi.create.mockResolvedValue(right)
    marksApi.update.mockRejectedValue(offline)
    marksApi.resolve.mockRejectedValue(offline)
    marksApi.list.mockResolvedValue({ changed: true, marks: [wide, right], etag: '"1.b"' })
    await click('Remove word: three')
    await waitFor(() => expect(marksApi.resolve).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(marksApi.list.mock.calls.length).toBeGreaterThanOrEqual(3))
    await act(async () => {})
    // The right part starts later, so it is drawn over the end of the left one: both show.
    expect(markTexts()).toEqual(['m1:one two three ', 'm2:four'])
    expect(screen.getByRole('dialog', { name: 'Mark' })).toBeInTheDocument()
  })

  it('a 404 on the PATCH (the mark was cleared meanwhile) clears the right part too and closes the dialog', async () => {
    await show()
    await tap('three')
    marksApi.create.mockResolvedValue(right)
    marksApi.update.mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }))
    marksApi.resolve.mockResolvedValue(cleared(['m2']))
    marksApi.list.mockResolvedValue({ changed: true, marks: [], etag: '"1.b"' })
    await click('Remove word: three')
    await waitFor(() => expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['m2']))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText('This mark was already cleared.')).toBeInTheDocument()
    expect(document.querySelector('mark')).toBeNull()
  })

  it('at 100 marks, counted with every status, a middle word is disabled with the reason and an end word is not', async () => {
    const others = Array.from({ length: 98 }, (_, i) => ({ ...wide, id: `x${i}`, post_id: `gone-${i}`, start: 0, end: 3, quote: 'old', status: i % 2 ? 'stale' : 'gone' }))
    await show([wide, { ...wide, id: 'x-ok', kind: 'voice', start: 19, end: 23, quote: 'five' }, ...others])
    await tap('three')
    const middle = screen.getByRole('button', { name: 'Remove word: three' })
    expect(middle).toHaveAttribute('aria-disabled', 'true')
    expect(middle).toHaveAccessibleDescription('At the limit of 100 marks')
    fireEvent.click(middle)
    expect(marksApi.create).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await tap('four')
    expect(screen.getByRole('button', { name: 'Remove word: four' })).not.toHaveAttribute('aria-disabled')
  })

  it('99 marks leave room for one more: the split is not disabled', async () => {
    const others = Array.from({ length: 97 }, (_, i) => ({ ...wide, id: `y${i}`, post_id: `gone-${i}`, start: 0, end: 3, quote: 'old', status: 'stale' }))
    await show([wide, { ...wide, id: 'y-ok', kind: 'voice', start: 19, end: 23, quote: 'five' }, ...others])
    await tap('three')
    expect(screen.getByRole('button', { name: 'Remove word: three' })).not.toHaveAttribute('aria-disabled')
  })

  it('a live update that moves the mark hides "Remove word" and the bold word', async () => {
    await show()
    await tap('three')
    expect(screen.getByRole('button', { name: 'Remove word: three' })).toBeInTheDocument()
    marksApi.list.mockResolvedValue({ changed: true, marks: [{ ...wide, start: 4, end: 23, quote: 'two three four five' }], etag: '"1.b"' })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(actionLabels()).toEqual(['Remove mark', 'Cancel', 'Save']))
    expect(document.querySelector('blockquote strong')).toBeNull()
  })
})
