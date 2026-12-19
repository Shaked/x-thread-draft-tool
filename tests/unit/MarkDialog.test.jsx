// The mark dialog (docs/plans/draft-marks.md 3.6): focus, the order of the actions, the note rule, Enter saves, and what a 404 does.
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
  const onClose = vi.fn()
  const mark = { quote: 'שלום עולם', kind: 'note', note: '', ...props.mark }
  render(<MarkDialog mark={mark} saved={props.saved ?? false} onSave={onSave} onRemove={onRemove} onClose={onClose} />)
  return { onSave, onRemove, onClose }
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
})
