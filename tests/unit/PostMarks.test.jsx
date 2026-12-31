// The marks list under each post (docs/plans/draft-marks.md 3.5, Task 6): the rows and their states, the accessible name, the list of marks
// on removed posts, and a row that opens the shared mark dialog in edit mode (no mark mode on screen).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PostBox from '../../src/components/PostBox.jsx'
import PostMarks, { RemovedPostMarks } from '../../src/components/PostMarks.jsx'
import { MarksContext, MarksProvider } from '../../src/utils/marksContext.js'
import { ToastProvider, useToast } from '../../src/ui/Toast.jsx'
import { marksApi } from '../../src/utils/api'
import { setMarkers } from '../../src/utils/customKinds.js'

vi.mock('../../src/utils/api', () => ({
  marksApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), resolve: vi.fn() }
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const mark = (over = {}) => ({ id: 'm1', post_id: 'p1', kind: 'hebrew', start: 0, end: 4, quote: 'שלום', note: '', status: 'ok', ...over })

function withMarks(marks, ui, openMark = vi.fn()) {
  render(<MarksContext.Provider value={{ marks, openMark }}>{ui}</MarksContext.Provider>)
  return openMark
}
const rows = () => screen.queryAllByRole('button')

describe('PostMarks', () => {
  it('shows nothing for a post with no open mark', () => {
    const { container } = render(
      <MarksContext.Provider value={{ marks: [mark({ post_id: 'p2' }), mark({ id: 'gone', status: 'gone' })], openMark: () => {} }}>
        <PostMarks postId="p1" />
      </MarksContext.Provider>
    )
    expect(container.innerHTML).toBe('')
  })

  it('a row: the colour sample, the short label and the quote, named "<Short>, <UI label>: <quote>", opening a dialog', () => {
    const openMark = withMarks([mark()], <PostMarks postId="p1" />)
    const row = screen.getByRole('button', { name: 'Hebrew, Fix the Hebrew: שלום' })
    expect(row).toHaveAttribute('aria-haspopup', 'dialog')
    expect(row.closest('ul')).toHaveClass('post-marks')
    const sample = row.querySelector('.post-marks__sample')
    expect(sample).toHaveClass('post-marks__sample--hebrew')
    expect(sample).toHaveAttribute('aria-hidden', 'true')
    expect(row.querySelector('.post-marks__kind')).toHaveTextContent('Hebrew')
    expect(row.querySelector('.post-marks__quote')).toHaveTextContent('שלום')
    expect(row.querySelector('.post-marks__quote')).toHaveAttribute('dir', 'auto')
    expect(row.querySelector('.post-marks__note')).toBeNull()
    expect(within(row).queryByText('Text changed')).toBeNull()
    expect(row).not.toHaveAttribute('aria-describedby')
    fireEvent.click(row)
    expect(openMark).toHaveBeenCalledWith('m1')
  })

  it('a mark of a marker of the account: its initials in the markers colour, named by its label once (#1148)', () => {
    setMarkers([{ id: 'custom:11111111-1111-4111-8111-111111111111', label: 'Needs a source', ask: 'Link it.', targets: ['text'] }])
    withMarks([mark({ kind: 'custom:11111111-1111-4111-8111-111111111111' }), mark({ id: 'm2', kind: 'custom:99999999-9999-4999-8999-999999999999' })], <PostMarks postId="p1" />)
    const row = screen.getByRole('button', { name: 'Needs a source: שלום' })
    expect(row.querySelector('.post-marks__sample')).toHaveClass('post-marks__sample--custom')
    expect(row.querySelector('.post-marks__sample')).toHaveTextContent('NA')
    expect(screen.getByRole('button', { name: 'Removed marker: שלום' })).toBeInTheDocument()
    setMarkers([])
  })

  it('a mark with a note has a second line with the note, which describes the row', () => {
    withMarks([mark({ kind: 'note', note: 'לכתוב בלשון יחיד' })], <PostMarks postId="p1" />)
    const row = screen.getByRole('button', { name: 'Note, My note: שלום' })
    const note = row.querySelector('.post-marks__note')
    expect(note).toHaveTextContent('לכתוב בלשון יחיד')
    expect(note).toHaveAttribute('dir', 'auto')
    expect(row).toHaveAccessibleDescription('לכתוב בלשון יחיד')
    expect(row.querySelector('.post-marks__kind')).toHaveTextContent('Note')
  })

  it('a stale mark (its text changed) shows the "Text changed" badge, which describes the row too', () => {
    withMarks([mark({ kind: 'shorter', status: 'stale', note: 'קצר' })], <PostMarks postId="p1" />)
    const row = screen.getByRole('button', { name: 'Shorter, Make it shorter: שלום' })
    expect(within(row).getByText('Text changed')).toHaveClass('ui-badge--warning')
    expect(row).toHaveAccessibleDescription('Text changed קצר')
  })

  it('lists the post’s marks in the order the store gives them (text order), each kind with its short label', () => {
    const marks = [
      mark({ id: 'a', kind: 'voice', start: 0, end: 4 }),
      mark({ id: 'b', kind: 'clearer', start: 5, end: 9, quote: 'עולם', status: 'moved' }),
      mark({ id: 'c', post_id: 'p2', kind: 'note', note: 'x' })
    ]
    withMarks(marks, <PostMarks postId="p1" />)
    expect(rows().map((row) => row.getAttribute('aria-label'))).toEqual(['My voice, Rephrase like me: שלום', 'Clearer, Make it clearer: עולם'])
    expect(rows().map((row) => row.querySelector('.post-marks__kind').textContent)).toEqual(['My voice', 'Clearer'])
    // Label in name (WCAG 2.5.3): the name starts with the words the row shows.
    for (const row of rows()) expect(row.getAttribute('aria-label').startsWith(`${row.querySelector('.post-marks__kind').textContent}, `)).toBe(true)
  })
})

describe('PostBox', () => {
  const post = { id: 'p1', text: 'שלום עולם', images: [], embeddedTweet: null }
  const renderPost = (marks) =>
    render(
      <MemoryRouter>
        <ToastProvider>
          <MarksContext.Provider value={{ marks, openMark: () => {} }}>
            <PostBox post={post} index={0} totalPosts={1} onChange={() => {}} onRemove={() => {}} />
          </MarksContext.Provider>
        </ToastProvider>
      </MemoryRouter>
    )

  it('draws the post’s marks list under the text in edit mode, from the marks context', () => {
    renderPost([mark(), mark({ id: 'other', post_id: 'p2' })])
    const textarea = screen.getByRole('textbox', { name: 'Post 1 text' })
    const row = screen.getByRole('button', { name: 'Hebrew, Fix the Hebrew: שלום' })
    expect(textarea.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.querySelectorAll('.post-marks__row')).toHaveLength(1)
  })

  it('draws no list with no marks (outside a marks provider too)', () => {
    renderPost([])
    expect(document.querySelector('.post-marks')).toBeNull()
  })
})

describe('RemovedPostMarks', () => {
  it('shows nothing when no mark lost its post', () => {
    const { container } = render(
      <MarksContext.Provider value={{ marks: [mark()], openMark: () => {} }}>
        <RemovedPostMarks />
      </MarksContext.Provider>
    )
    expect(container.innerHTML).toBe('')
  })

  it('lists the marks of removed posts under the heading "Marks on removed posts"', () => {
    const openMark = withMarks([mark(), mark({ id: 'g1', post_id: 'old', status: 'gone', kind: 'voice', quote: 'ישן' })], <RemovedPostMarks />)
    const section = screen.getByRole('region', { name: 'Marks on removed posts' })
    expect(within(section).getByRole('heading', { name: 'Marks on removed posts' })).toHaveClass('post-marks__heading')
    expect(within(section).getAllByRole('button').map((row) => row.getAttribute('aria-label'))).toEqual(['My voice, Rephrase like me: ישן'])
    fireEvent.click(within(section).getByRole('button'))
    expect(openMark).toHaveBeenCalledWith('g1')
  })
})

// A row opens the one dialog that MarksProvider draws: here no mark mode is on screen, as in edit mode.
const posts = [{ id: 'p1', text: 'שלום עולם יפה' }]
const saved = { id: 'm1', post_id: 'p1', kind: 'hebrew', start: 5, end: 9, quote: 'עולם', note: '', status: 'ok', created_at: 't', updated_at: 't' }

function EditScreen({ list = posts }) {
  const toast = useToast()
  return (
    <MarksProvider draftId="d1" enabled posts={list} flush={async () => true} toast={toast}>
      {list.map((post) => (
        <PostMarks key={post.id} postId={post.id} />
      ))}
      <RemovedPostMarks />
    </MarksProvider>
  )
}

async function showEditMode(marks = [saved], list = posts) {
  marksApi.list.mockResolvedValue({ changed: true, marks, etag: '"1.a"' })
  render(
    <ToastProvider>
      <EditScreen list={list} />
    </ToastProvider>
  )
  await waitFor(() => expect(document.querySelector('.post-marks__row')).not.toBeNull())
}

describe('PostMarks with the mark dialog', () => {
  it('a row opens the dialog: change the colour, write a note and Save sends the change; the row shows it', async () => {
    await showEditMode()
    fireEvent.click(screen.getByRole('button', { name: 'Hebrew, Fix the Hebrew: עולם' }))
    await screen.findByRole('dialog', { name: 'Mark' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save' }))
    marksApi.update.mockResolvedValue({ ...saved, kind: 'clearer', note: 'ברור יותר', updated_at: 't2' })
    fireEvent.click(screen.getByRole('radio', { name: 'Make it clearer' }))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'ברור יותר' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    expect(marksApi.update).toHaveBeenCalledWith('d1', 'm1', { kind: 'clearer', note: 'ברור יותר' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const row = screen.getByRole('button', { name: 'Clearer, Make it clearer: עולם' })
    expect(row.querySelector('.post-marks__note')).toHaveTextContent('ברור יותר')
  })

  it('Remove mark in the dialog clears the mark, and its row goes', async () => {
    await showEditMode()
    fireEvent.click(screen.getByRole('button', { name: 'Hebrew, Fix the Hebrew: עולם' }))
    await screen.findByRole('dialog', { name: 'Mark' })
    marksApi.resolve.mockResolvedValue({ cleared: ['m1'], not_found: [], open: 0 })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove mark' }))
    })
    expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['m1'], 'dismissed')
    expect(await screen.findByText('Mark removed')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('.post-marks__row')).toBeNull()
  })

  it('a mark of a removed post opens with no word buttons and can be removed', async () => {
    await showEditMode([{ ...saved, post_id: 'old' }])
    expect(screen.getByRole('region', { name: 'Marks on removed posts' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Hebrew, Fix the Hebrew: עולם' }))
    await screen.findByRole('dialog', { name: 'Mark' })
    expect(screen.queryByRole('button', { name: 'Add word before' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add word after' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove mark' })).toBeInTheDocument()
  })

  it('the dialog closes when marks stop being available, and does not come back with them', async () => {
    marksApi.list.mockResolvedValue({ changed: true, marks: [saved], etag: '"1.a"' })
    const Toggle = ({ enabled }) => {
      const toast = useToast()
      return (
        <MarksProvider draftId="d1" enabled={enabled} posts={posts} flush={async () => true} toast={toast}>
          <PostMarks postId="p1" />
        </MarksProvider>
      )
    }
    const { rerender } = render(
      <ToastProvider>
        <Toggle enabled />
      </ToastProvider>
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Hebrew, Fix the Hebrew: עולם' }))
    await screen.findByRole('dialog', { name: 'Mark' })
    rerender(
      <ToastProvider>
        <Toggle enabled={false} />
      </ToastProvider>
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    rerender(
      <ToastProvider>
        <Toggle enabled />
      </ToastProvider>
    )
    await screen.findByRole('button', { name: 'Hebrew, Fix the Hebrew: עולם' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a late Save answer of a closed dialog does not close the next one', async () => {
    await showEditMode()
    const row = () => screen.getByRole('button', { name: 'Hebrew, Fix the Hebrew: עולם' })
    fireEvent.click(row())
    await screen.findByRole('dialog', { name: 'Mark' })
    let answer
    marksApi.update.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'first' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(row())
    await screen.findByRole('dialog', { name: 'Mark' })
    await act(async () => answer({ ...saved, note: 'first', updated_at: 't2' }))
    expect(screen.getByRole('dialog', { name: 'Mark' })).toBeInTheDocument()
  })

  it('a stale mark opens with its stored quote and no word buttons', async () => {
    await showEditMode([saved], [{ id: 'p1', text: 'טקסט אחר לגמרי' }])
    const row = screen.getByRole('button', { name: 'Hebrew, Fix the Hebrew: עולם' })
    expect(within(row).getByText('Text changed')).toBeInTheDocument()
    fireEvent.click(row)
    await screen.findByRole('dialog', { name: 'Mark' })
    expect(document.querySelector('blockquote')).toHaveTextContent('עולם')
    expect(screen.queryByRole('button', { name: 'Add word after' })).toBeNull()
  })
})
