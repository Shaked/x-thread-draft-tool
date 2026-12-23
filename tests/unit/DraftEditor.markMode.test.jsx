// Mark mode in the editor (docs/plans/draft-marks.md Tasks 4, 5 and 6): the button, the switch, the read-only screen and what hides them.
// Where mark features are not available, no marks request is made either (Task 5).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DraftEditor from '../../src/pages/DraftEditor.jsx'
import { draftsApi, keysApi, marksApi } from '../../src/utils/api'
import { get as idbGet } from 'idb-keyval'
import { MODE_KEY } from '../../src/utils/useMarkMode'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'

vi.mock('../../src/utils/api', () => ({
  draftsApi: { get: vi.fn(), update: vi.fn(), check: vi.fn() },
  authApi: { login: vi.fn() },
  keysApi: { get: vi.fn() },
  marksApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), resolve: vi.fn() }
}))
vi.mock('idb-keyval', () => ({ set: vi.fn(async () => {}), get: vi.fn(async () => undefined), del: vi.fn(async () => {}) }))
// A plain text box per post stands for the editor, so the test can see that mark mode has none.
vi.mock('../../src/components/ThreadComposer', () => ({
  default: ({ posts }) => posts.map((post, i) => <textarea key={post.id} aria-label={`Post ${i + 1} text`} defaultValue={post.text} />)
}))
vi.mock('../../src/components/ShareLinkButton', () => ({ default: () => null }))
vi.mock('../../src/components/ShareViewersPanel', () => ({ default: () => null }))
vi.mock('../../src/components/ExportOptions', () => ({ default: () => null }))
vi.mock('../../src/components/AppBar', () => ({ default: ({ children }) => <div>{children}</div> }))
vi.mock('../../src/components/AppMenu', () => ({ default: () => null }))

const draft = (over = {}) => ({
  id: 'd1', version: 3, title: 'My draft', is_published: false,
  posts: [{ id: 'p1', text: 'GitHub הוא כלי טוב', images: [] }, { id: 'p2', text: 'second post', images: [] }],
  ...over
})
const owner = (marks = 'on', mark_brush) => ({ id: 'u1', login: 'owner', flags: { marks, ...(mark_brush ? { mark_brush } : {}) } })

function renderEditor(user = owner()) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={['/draft/d1']}>
        <ConfirmProvider>
          <Routes>
            <Route path="/draft/:id" element={<DraftEditor user={user} />} />
          </Routes>
        </ConfirmProvider>
      </MemoryRouter>
    </ToastProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  draftsApi.get.mockResolvedValue(draft())
  draftsApi.update.mockResolvedValue({ ...draft(), version: 4 })
  marksApi.list.mockResolvedValue({ changed: true, marks: [], etag: '"3.0"' })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  idbGet.mockImplementation(async () => undefined)
})

describe('DraftEditor mark mode', () => {
  it('shows "Mark words" beside the Lock button when the flag is on, and enters and leaves mark mode', async () => {
    renderEditor()
    const mark = await screen.findByRole('button', { name: 'Mark words' })
    expect(mark.parentElement).toBe(screen.getByRole('button', { name: 'Lock this draft' }).parentElement.parentElement)
    expect(screen.getByLabelText('Post 1 text')).toBeInTheDocument()

    fireEvent.click(mark)
    await screen.findByRole('group', { name: 'Mark colour' })
    expect(localStorage.getItem(MODE_KEY)).toBe('mark')
    expect(screen.getByText('Tap words: Fix the Hebrew')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(await screen.findByLabelText('Post 1 text')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Mark colour' })).toBeNull()
    expect(localStorage.getItem(MODE_KEY)).toBe('edit')
  })

  it('shows the posts read only in mark mode: the text, the numbers, no textarea and no Lock button', async () => {
    renderEditor()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark words' }))
    await screen.findByRole('group', { name: 'Mark colour' })
    expect(document.querySelector('textarea')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lock this draft' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark words' })).toBeNull()
    const posts = [...document.querySelectorAll('.marked-text')]
    expect(posts.map((p) => p.textContent)).toEqual(['GitHub הוא כלי טוב', 'second post'])
    expect([...document.querySelectorAll('.mark-view__number')].map((n) => n.textContent)).toEqual(['1/2', '2/2'])
    expect(screen.getByLabelText('Draft title')).toBeDisabled()
  })

  it('gives each post the editor direction: a Hebrew post that starts with English is right to left in both modes', async () => {
    renderEditor()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark words' }))
    await screen.findByRole('group', { name: 'Mark colour' })
    expect([...document.querySelectorAll('.marked-text')].map((p) => p.getAttribute('dir'))).toEqual(['rtl', 'ltr'])
  })

  it('changes the hint line with the chosen colour and saves nothing', async () => {
    renderEditor()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark words' }))
    fireEvent.click(await screen.findByRole('radio', { name: 'Rephrase like me' }))
    expect(screen.getByText('Tap words: Rephrase like me')).toBeInTheDocument()
    expect(draftsApi.update).not.toHaveBeenCalled()
  })

  it('with the flag mark_brush off, mark mode is what main has: the old hint, no brush class, no listener on the view (brush plan I-B6)', async () => {
    const add = vi.spyOn(Element.prototype, 'addEventListener')
    renderEditor(owner('on', 'off'))
    fireEvent.click(await screen.findByRole('button', { name: 'Mark words' }))
    await screen.findByRole('group', { name: 'Mark colour' })
    expect(screen.getByText('Tap words: Fix the Hebrew')).toBeInTheDocument()
    expect(screen.queryByText(/Swipe/)).toBeNull()
    expect(document.querySelector('.marked-text--brush')).toBeNull()
    expect([...document.querySelectorAll('.marked-text')].map((p) => p.className)).toEqual(['marked-text', 'marked-text'])
    const own = add.mock.calls.filter((_call, index) => add.mock.contexts[index]?.classList?.contains('mark-view')).map(([name]) => name)
    expect(own).toEqual([])
    add.mockRestore()
  })

  it('with the flag mark_brush on, the hint says swipe and the text has the brush class', async () => {
    renderEditor(owner('on', 'on'))
    fireEvent.click(await screen.findByRole('button', { name: 'Mark words' }))
    await screen.findByRole('group', { name: 'Mark colour' })
    expect(screen.getByText('Swipe or tap words: Fix the Hebrew')).toBeInTheDocument()
    expect([...document.querySelectorAll('.marked-text')].map((p) => p.className)).toEqual(['marked-text marked-text--brush', 'marked-text marked-text--brush'])
  })

  it.each([
    ['off', false, 'Done'],
    ['on', true, 'Edit']
  ])('with the flag slim_header %s, the title and the save badge are in the bar in mark mode: %s, and the button says %s (#1022)', async (slim_header, inBar, label) => {
    const user = owner()
    const { container } = renderEditor({ ...user, flags: { ...user.flags, slim_header } })
    const bar = () => container.querySelector('.ui-page-header__bar')
    const title = await screen.findByLabelText('Draft title')
    expect(title).toBeEnabled()
    expect(bar().contains(title)).toBe(false) // edit mode: the title keeps its own row
    expect(bar().contains(screen.getByText('Saved'))).toBe(inBar)

    fireEvent.click(screen.getByRole('button', { name: 'Mark words' }))
    expect(await screen.findByRole('button', { name: label })).toBeInTheDocument()
    expect(screen.getAllByText('Saved')).toHaveLength(1)
    expect(screen.getByLabelText('Draft title')).toBeDisabled()
    expect(bar().contains(screen.getByLabelText('Draft title'))).toBe(inBar)
  })

  it('with marks off, mark_brush on shows nothing of marks either', async () => {
    renderEditor(owner('off', 'on'))
    await screen.findByLabelText('Post 1 text')
    expect(screen.queryByRole('button', { name: 'Mark words' })).toBeNull()
  })

  it('opens in mark mode when it was the last mode on this device', async () => {
    localStorage.setItem(MODE_KEY, 'mark')
    renderEditor()
    await screen.findByRole('group', { name: 'Mark colour' })
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('loads the marks of the draft once when mark features are available, and draws them', async () => {
    marksApi.list.mockResolvedValue({
      changed: true,
      etag: '"3.a"',
      marks: [{ id: 'm1', post_id: 'p2', kind: 'shorter', start: 0, end: 6, quote: 'second', note: '', status: 'ok' }]
    })
    localStorage.setItem(MODE_KEY, 'mark')
    renderEditor()
    await waitFor(() => expect(document.querySelector('mark[data-mark="m1"]')).not.toBeNull())
    expect(document.querySelector('mark[data-mark="m1"]').textContent).toBe('second')
    expect(marksApi.list).toHaveBeenCalledTimes(1)
    expect(marksApi.list).toHaveBeenCalledWith('d1')
  })

  it('lists the marks of removed posts in both modes, and a row opens the mark dialog in edit mode', async () => {
    marksApi.list.mockResolvedValue({
      changed: true,
      etag: '"3.b"',
      marks: [{ id: 'g1', post_id: 'removed', kind: 'voice', start: 0, end: 3, quote: 'old', note: '', status: 'ok' }]
    })
    renderEditor()
    const section = await screen.findByRole('region', { name: 'Marks on removed posts' })
    expect(screen.getByLabelText('Post 1 text')).toBeInTheDocument()
    fireEvent.click(within(section).getByRole('button', { name: 'My voice, Rephrase like me: old' }))
    expect(await screen.findByRole('dialog', { name: 'Mark' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove mark' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Mark words' }))
    await screen.findByRole('group', { name: 'Mark colour' })
    expect(screen.getByRole('region', { name: 'Marks on removed posts' })).toBeInTheDocument()
  })

  it('shows nothing of marks when the flag is off, even if mark was the last mode', async () => {
    localStorage.setItem(MODE_KEY, 'mark')
    renderEditor(owner('off'))
    await screen.findByLabelText('Post 1 text')
    expect(screen.queryByRole('button', { name: /Mark words/ })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Mark colour' })).toBeNull()
    expect(marksApi.list).not.toHaveBeenCalled()
  })

  it('shows nothing of marks when the answer has no marks flag', async () => {
    renderEditor({ id: 'u1', login: 'owner' })
    await screen.findByLabelText('Post 1 text')
    expect(screen.queryByRole('button', { name: /Mark words/ })).toBeNull()
    expect(marksApi.list).not.toHaveBeenCalled()
  })

  it('shows nothing of marks on a published draft', async () => {
    draftsApi.get.mockResolvedValue(draft({ is_published: true }))
    renderEditor()
    await screen.findByLabelText('Post 1 text')
    expect(screen.queryByRole('button', { name: /Mark words/ })).toBeNull()
    expect(marksApi.list).not.toHaveBeenCalled()
  })

  it('shows nothing of marks on a locked draft, even if mark was the last mode', async () => {
    localStorage.setItem(MODE_KEY, 'mark')
    draftsApi.get.mockResolvedValue(draft({ locked: true }))
    keysApi.get.mockResolvedValue({ id: 'k1' })
    renderEditor()
    // With no key open in this tab, the screen asks for one and shows no text.
    await screen.findByRole('button', { name: 'Unlock' })
    expect(screen.queryByRole('button', { name: /Mark words/ })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Mark colour' })).toBeNull()
    expect(marksApi.list).not.toHaveBeenCalled()
  })

  it('saves a pending edit before the screen switches, and the edit is still there after Done', async () => {
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    fireEvent.change(title, { target: { value: 'My draft, edited' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mark words' }))
    await screen.findByRole('group', { name: 'Mark colour' })
    expect(draftsApi.update).toHaveBeenCalledWith('d1', expect.objectContaining({ title: 'My draft, edited' }), 3, expect.anything())
    expect(screen.queryByText('Images upload automatically. Changes save as you type.')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(await screen.findByLabelText('Draft title')).toHaveValue('My draft, edited')
    expect(screen.getByText('Images upload automatically. Changes save as you type.')).toBeInTheDocument()
  })

  it('shows nothing of marks on a copy kept in this browser, which may hold edits that were never saved', async () => {
    localStorage.setItem(MODE_KEY, 'mark')
    draftsApi.get.mockRejectedValue(Object.assign(new Error('offline'), { status: 503 }))
    idbGet.mockImplementation(async key => (key === 'draft-d1' ? draft() : undefined))
    renderEditor()
    await screen.findByLabelText('Post 1 text')
    expect(screen.queryByRole('button', { name: /Mark words/ })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Mark colour' })).toBeNull()
    expect(marksApi.list).not.toHaveBeenCalled()
  })

  it('stays in edit mode with a toast when the pending save fails', async () => {
    draftsApi.update.mockRejectedValue(new Error('offline'))
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    fireEvent.change(title, { target: { value: 'My draft, edited' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mark words' }))
    expect(await screen.findByText('Your edits could not be saved. Try again.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark words' })).not.toHaveAttribute('aria-busy'))
    expect(screen.queryByRole('group', { name: 'Mark colour' })).toBeNull()
    expect(localStorage.getItem(MODE_KEY)).toBeNull()
  })
})
