// "Mark text" in edit mode (docs/plans/draft-marks.md 3.4, Task 7): the range comes from the press (`pointerdown`, or the key that presses
// the button), also when the selection is gone at click time, and at click time only when no press came first; spaces at the ends are
// trimmed; with nothing selected, or more than 1000 characters, a toast says so; the
// shared mark dialog opens at once on a note mark with the note focused, and Save waits for the editor's save, then creates the mark.
// A 409 `stale_text` says "The post changed. Select the text again."
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PostBox from '../../src/components/PostBox.jsx'
import { MarksContext, MarksProvider } from '../../src/utils/marksContext.js'
import { ToastProvider, useToast } from '../../src/ui/Toast.jsx'
import { marksApi } from '../../src/utils/api'

vi.mock('../../src/utils/api', () => ({
  marksApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), resolve: vi.fn() }
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const TEXT = 'שלום לכולם, היום אני כותב.'
const post = { id: 'p1', text: TEXT, images: [], embeddedTweet: null }

function withStore(store, { readOnly = false, index = 0, shown = post } = {}) {
  render(
    <MemoryRouter>
      <ToastProvider>
        <MarksContext.Provider value={{ marks: [], ...store }}>
          <PostBox post={shown} index={index} totalPosts={3} onChange={() => {}} onRemove={() => {}} readOnly={readOnly} />
        </MarksContext.Provider>
      </ToastProvider>
    </MemoryRouter>
  )
}
const textarea = () => screen.getByRole('textbox', { name: /^Post \d text$/ })
const button = () => screen.getByRole('button', { name: /^Mark text in post/ })
const select = (start, end) => textarea().setSelectionRange(start, end)
// A tap: the press reads the selection; the click comes after, here with the selection already collapsed (as a phone may do on the tap).
function tap({ collapse = true } = {}) {
  fireEvent.pointerDown(button())
  if (collapse) select(0, 0)
  fireEvent.click(button())
}

describe('Mark text button', () => {
  it('shows in the post toolbar only while mark features are available, named with the post number and opening a dialog', () => {
    withStore({ enabled: true, openNew: vi.fn() }, { index: 1 })
    const shown = screen.getByRole('button', { name: 'Mark text in post 2' })
    expect(shown).toHaveTextContent('Mark text')
    expect(shown).toHaveAttribute('aria-haspopup', 'dialog')
    expect(shown).not.toHaveAttribute('aria-disabled')
    expect(shown.closest('.post-toolbar')).not.toBeNull()
    cleanup()
    withStore({ enabled: false, openNew: vi.fn() })
    expect(screen.queryByRole('button', { name: /Mark text/ })).toBeNull()
    cleanup()
    // Read only (a locked or published draft): no toolbar at all.
    withStore({ enabled: true, openNew: vi.fn() }, { readOnly: true })
    expect(screen.queryByRole('button', { name: /Mark text/ })).toBeNull()
  })

  it('asks for a GIF from the toolbar with Mark media on, and takes it back on a second press', () => {
    const media = { add: vi.fn(), clear: vi.fn() }
    const store = { enabled: true, openNew: vi.fn(), media, markerMode: { media: true } }
    const gif = () => screen.queryByRole('button', { name: 'Ask AI for a GIF on post 1' })
    withStore(store)
    fireEvent.click(gif())
    expect(media.add).toHaveBeenCalledWith({ post_id: 'p1', target: 'post', quote: '' }, 'add_gif')
    cleanup()
    const mark = { id: 'm1', post_id: 'p1', target: 'post', kind: 'add_gif', status: 'ok' }
    withStore({ ...store, marks: [mark] })
    expect(gif()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(gif())
    expect(media.clear).toHaveBeenCalledWith(mark)
    cleanup()
    withStore({ ...store, markerMode: { media: false } })
    expect(gif()).toBeNull()
  })

  it('is hidden outside a marks provider', () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <PostBox post={post} index={0} totalPosts={1} onChange={() => {}} />
        </ToastProvider>
      </MemoryRouter>
    )
    expect(screen.queryByRole('button', { name: /Mark text/ })).toBeNull()
  })

  it('takes the range from pointerdown, also when the selection is gone at click time', () => {
    const openNew = vi.fn()
    withStore({ enabled: true, openNew })
    const start = TEXT.indexOf('היום')
    select(start, start + 'היום אני'.length)
    tap()
    expect(openNew).toHaveBeenCalledTimes(1)
    expect(openNew).toHaveBeenCalledWith({ post_id: 'p1', start, end: start + 'היום אני'.length, quote: 'היום אני', kind: 'note', note: '' })
  })

  it('trims spaces at both ends of the selection, and keeps exact character offsets inside a word', () => {
    const openNew = vi.fn()
    withStore({ enabled: true, openNew })
    const start = TEXT.indexOf(' לכולם')
    select(start, start + ' לכולם, '.length)
    tap()
    expect(openNew).toHaveBeenLastCalledWith(expect.objectContaining({ start: start + 1, end: start + ' לכולם,'.length, quote: 'לכולם,' }))
    // Part of a word: the characters, not the word.
    select(1, 3)
    tap()
    expect(openNew).toHaveBeenLastCalledWith(expect.objectContaining({ start: 1, end: 3, quote: TEXT.slice(1, 3) }))
  })

  it('with no selection, or only spaces, shows "Select text in the post first." and opens nothing', async () => {
    const openNew = vi.fn()
    withStore({ enabled: true, openNew })
    select(4, 4)
    tap({ collapse: false })
    expect(await screen.findByText('Select text in the post first.')).toBeInTheDocument()
    const space = TEXT.indexOf(' ')
    select(space, space + 1)
    tap({ collapse: false })
    expect(openNew).not.toHaveBeenCalled()
  })

  it('a press’s range wins over the selection at click time, and is used once', () => {
    const openNew = vi.fn()
    withStore({ enabled: true, openNew })
    select(0, 4)
    fireEvent.pointerDown(button())
    // The selection changed between the press and the click (a phone moved it): the press's range is the one marked.
    select(5, 10)
    fireEvent.click(button())
    expect(openNew).toHaveBeenLastCalledWith(expect.objectContaining({ start: 0, end: 4, quote: 'שלום' }))
    // The next click has no press of its own: it does not reuse the stored range.
    select(0, 0)
    fireEvent.click(button())
    expect(openNew).toHaveBeenCalledTimes(1)
  })

  it('a click with no press before it (a screen reader’s browse mode) reads the selection at click time', async () => {
    const openNew = vi.fn()
    withStore({ enabled: true, openNew })
    select(0, 4)
    fireEvent.click(button())
    expect(openNew).toHaveBeenCalledWith({ post_id: 'p1', start: 0, end: 4, quote: 'שלום', kind: 'note', note: '' })
    select(2, 2)
    fireEvent.click(button())
    expect(openNew).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Select text in the post first.')).toBeInTheDocument()
  })

  it('a selection over 1000 characters says "Select at most 1000 characters." and opens nothing; 1000 opens the dialog', async () => {
    const openNew = vi.fn()
    const long = { ...post, text: 'א'.repeat(1001) }
    withStore({ enabled: true, openNew }, { shown: long })
    select(0, 1001)
    tap()
    expect(await screen.findByText('Select at most 1000 characters.')).toBeInTheDocument()
    expect(openNew).not.toHaveBeenCalled()
    select(1, 1001)
    tap()
    expect(openNew).toHaveBeenCalledWith(expect.objectContaining({ start: 1, end: 1001 }))
  })

  it('works from the keyboard: the key that presses the button reads the selection', () => {
    const openNew = vi.fn()
    withStore({ enabled: true, openNew })
    select(0, 4)
    fireEvent.keyDown(button(), { key: 'Enter' })
    fireEvent.click(button())
    expect(openNew).toHaveBeenCalledWith(expect.objectContaining({ start: 0, end: 4, quote: 'שלום' }))
  })

  it('prevents the mousedown default, so the focus and the visible selection can stay in the textarea', () => {
    withStore({ enabled: true, openNew: vi.fn() })
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    button().dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })
})

function EditScreen({ flush }) {
  const toast = useToast()
  return (
    <MarksProvider draftId="d1" enabled posts={[post]} flush={flush} toast={toast}>
      <PostBox post={post} index={0} totalPosts={1} onChange={() => {}} />
    </MarksProvider>
  )
}
async function showEdit(flush = vi.fn(async () => true)) {
  marksApi.list.mockResolvedValue({ changed: true, marks: [], etag: '"1.a"' })
  render(
    <MemoryRouter>
      <ToastProvider>
        <EditScreen flush={flush} />
      </ToastProvider>
    </MemoryRouter>
  )
  await waitFor(() => expect(marksApi.list).toHaveBeenCalled())
  return flush
}
const saved = (over = {}) => ({ id: 'n1', post_id: 'p1', kind: 'note', start: 0, end: 4, quote: 'שלום', note: 'x', status: 'ok', created_at: 't1', updated_at: 't1', ...over })

describe('Mark text with the shared mark dialog', () => {
  it('opens the dialog at once with the quote and the note focused; Enter waits for the editor’s save, then creates the mark', async () => {
    const order = []
    const flush = await showEdit(vi.fn(async () => order.push('flush') && true))
    const start = TEXT.indexOf('היום')
    select(start, start + 4)
    tap()
    const dialog = screen.getByRole('dialog', { name: 'Mark' })
    expect(dialog.querySelector('blockquote')).toHaveTextContent('היום')
    expect(document.activeElement).toBe(screen.getByLabelText('Note'))
    expect(screen.getByRole('radio', { name: 'My note' })).toBeChecked()
    expect(screen.queryByRole('button', { name: 'Remove mark' })).toBeNull()
    expect(marksApi.create).not.toHaveBeenCalled()
    marksApi.create.mockImplementation(async (_draft, spec) => {
      order.push('POST')
      return saved({ ...spec, id: 'n1' })
    })
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'מילה אחרת' } })
    await act(async () => {
      fireEvent.submit(screen.getByLabelText('Note').closest('form'))
    })
    expect(flush).toHaveBeenCalled()
    expect(order).toEqual(['flush', 'POST'])
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start, end: start + 4, quote: 'היום', kind: 'note', note: 'מילה אחרת' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Note, My note: היום' })).toBeInTheDocument()
  })

  it('Cancel saves nothing', async () => {
    await showEdit()
    select(0, 4)
    tap()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(marksApi.create).not.toHaveBeenCalled()
  })

  it('a 409 stale_text (the post changed during the save) shows "The post changed. Select the text again."', async () => {
    await showEdit()
    select(0, 4)
    tap()
    marksApi.create.mockRejectedValue(Object.assign(new Error('The post text changed. Save, then mark again.'), { status: 409, code: 'stale_text' }))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'הערה' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(await screen.findByText('The post changed. Select the text again.')).toBeInTheDocument()
    expect(screen.queryByText('The post text changed. Save, then mark again.')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Note, My note/ })).toBeNull()
  })
})
