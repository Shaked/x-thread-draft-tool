import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import MarkView from '../../src/components/MarkView.jsx'
import { setMarkers } from '../../src/utils/customKinds.js'
import { MarksProvider } from '../../src/utils/marksContext.js'
import { ToastProvider, useToast } from '../../src/ui/Toast.jsx'
import { marksApi } from '../../src/utils/api'

vi.mock('../../src/utils/api', () => ({
  marksApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), resolve: vi.fn() }
}))
vi.mock('../../src/components/TweetEmbed', () => ({ default: ({ url }) => <p>Embedded {url}</p> }))

afterEach(() => {
  cleanup()
  setMarkers([])
  vi.clearAllMocks()
})

const A = 'https://example.com/a.png'
const B = 'https://example.com/b.png'
const EMBED = 'https://x.com/someone/status/123'
const posts = [
  { id: 'p1', text: 'אחת שתיים', images: [A, { url: B }], embeddedTweet: EMBED },
  { id: 'p2', text: 'שלוש', images: [], embeddedTweet: null }
]
const row = (over) => ({ id: 'm1', post_id: 'p1', kind: 'note', start: null, end: null, note: '', options: null, status: 'ok', created_at: '2026-12-27T10:00:00.000Z', updated_at: '2026-12-27T10:00:00.000Z', ...over })

function Screen({ media = true, shown = posts }) {
  const toast = useToast()
  return (
    <MarksProvider draftId="d1" enabled posts={shown} flush={async () => true} toast={toast}>
      <MarkView posts={shown} kind="hebrew" media={media} />
    </MarksProvider>
  )
}
let saved
const create = async (draft, spec) => {
  const fresh = row({
    post_id: spec.post_id,
    id: spec.request_id ?? 'text-id',
    target: spec.target ?? 'text',
    quote: spec.image ?? spec.embed ?? spec.quote ?? '',
    kind: spec.kind,
    note: spec.note ?? '',
    options: spec.options ?? null
  })
  saved.push(fresh)
  return fresh
}

beforeEach(() => {
  saved = []
  marksApi.list.mockImplementation(async () => ({ changed: true, marks: [...saved], etag: '"1.a"' }))
  marksApi.create.mockImplementation(create)
  marksApi.update.mockImplementation(async (draft, id, patch) => {
    const next = { ...saved.find((mark) => mark.id === id), ...patch }
    saved = saved.map((mark) => mark.id === id ? next : mark)
    return next
  })
  marksApi.resolve.mockImplementation(async (draft, ids) => {
    saved = saved.filter((mark) => !ids.includes(mark.id))
    return { cleared: ids }
  })
})

async function show(marks = [], props = {}) {
  saved = [...marks]
  render(<ToastProvider><Screen {...props} /></ToastProvider>)
  await waitFor(() => expect(marksApi.list).toHaveBeenCalled())
  await act(async () => {}) // the marks of that answer are on the screen
}
const button = (name) => screen.getByRole('button', { name })
const click = (name) => fireEvent.click(button(name))
const enter = (input, value) => {
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
const review = (count, post = 1) => click(`Review ${count} ${count === 1 ? 'request' : 'requests'} on post ${post}`)
const options = (label) => [...screen.getByLabelText(label).options].map((item) => item.value)
const noDialog = () => {
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
}

describe('inline marking', () => {
  it('leaves media and its actions out without the flag', async () => {
    await show([], { media: false })
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByRole('group', { name: /Ask AI/ })).toBeNull()
    expect(screen.queryByText(`Embedded ${EMBED}`)).toBeNull()
  })

  it('keeps one set of controls with the selected full image, embed identity and post actions on either post', async () => {
    await show()
    expect(within(screen.getByRole('list', { name: 'Images of post 1' })).getAllByRole('button')).toHaveLength(2)
    expect(screen.getByRole('img', { name: 'Image 1 of post 1' })).toHaveAttribute('src', A)
    expect(button('View image 2 of post 1').querySelector('img')).toHaveAttribute('src', B)
    expect(screen.getAllByRole('group', { name: /Mark image/ })).toHaveLength(1)
    expect(await screen.findByText(`Embedded ${EMBED}`)).toBeInTheDocument()
    expect(screen.getByText(EMBED)).toHaveAttribute('dir', 'ltr')
    expect(button('Note on embedded post of post 1')).toBeInTheDocument()
    expect(button('Add an image on post 1')).toBeInTheDocument()
    expect(button('Add an image on post 2')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Images of post 2' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Mark embedded post of post 2' })).toBeNull()
    noDialog()
  })

  it('checks a removal before its POST finishes and queues undo without changing the image or text', async () => {
    let send
    marksApi.create.mockImplementationOnce((...args) => new Promise((resolve) => { send = () => resolve(create(...args)) }))
    await show()
    click('View image 2 of post 1')
    click('Remove it · image 2 of post 1')
    expect(button('Undo removal of image 2 of post 1')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('img', { name: 'Image 2 of post 1' })).toHaveAttribute('src', B)
    noDialog()
    await waitFor(() => expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', target: 'image', image: B, kind: 'remove', note: '', request_id: expect.any(String) }))
    review(1)
    expect(options('1 · Image 2')).toEqual(['remove', 'diagram', 'note'])
    click('Undo removal of image 2 of post 1')
    expect(marksApi.resolve).not.toHaveBeenCalled()
    await act(async () => send())
    expect(marksApi.resolve).toHaveBeenCalledWith('d1', [marksApi.create.mock.calls[0][1].request_id], 'cleanup')
    expect(button('Remove it · image 2 of post 1')).toHaveAttribute('aria-pressed', 'false')
    expect(document.querySelector('mark')).toBeNull()
  })

  it('waits for a nonempty comment, preserves existing marks and lets a second note coexist', async () => {
    await show()
    const name = 'Note on image 1 of post 1'
    click(name)
    expect(screen.getByRole('textbox', { name })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
    click(name)
    enter(screen.getByRole('textbox'), '   ')
    expect(marksApi.create).not.toHaveBeenCalled()
    click('Remove it · image 1 of post 1')
    for (const note of ['Check contrast', 'טקסט קטן']) {
      click(name)
      enter(screen.getByRole('textbox'), note)
    }
    await waitFor(() => expect(saved.map((mark) => [mark.kind, mark.note])).toEqual([['remove', ''], ['note', 'Check contrast'], ['note', 'טקסט קטן']]))
    expect(marksApi.update).not.toHaveBeenCalled()
    noDialog()
  })

  it('asks for one GIF, takes it back on a second press, and says when X would not show it', async () => {
    await show()
    click('Add a GIF on post 2')
    expect(screen.getByText('AI will add a GIF.')).toBeVisible()
    click('Add an image on post 2')
    expect(screen.getByText('X shows a GIF only when it is alone in a post.')).toBeVisible()
    await waitFor(() => expect(saved.map((mark) => mark.kind)).toEqual(['add_gif', 'add_image']))
    click('Add a GIF on post 2')
    await waitFor(() => expect(saved.map((mark) => mark.kind)).toEqual(['add_image']))
    click('Add a GIF on post 1')
    expect(screen.getAllByText('X shows a GIF only when it is alone in a post.')).toHaveLength(1)
  })

  it('lets AI choose the steps and defaults, limiting language and direction to that request', async () => {
    await show()
    click('Add an image on post 2')
    click('Make a diagram on post 2')
    review(2, 2)
    expect(options('1 · Whole post')).toEqual(['add_image', 'add_gif', 'add_embed', 'find_mine', 'diagram', 'post_length', 'note'])
    expect(screen.getByLabelText('Language')).toHaveValue('post')
    expect(screen.getByLabelText('Flow direction')).toHaveValue('reading')
    await waitFor(() => expect(saved[1]).toMatchObject({ target: 'post', kind: 'diagram', note: '', options: { language: 'post', direction: 'reading' } }))
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'he' } })
    fireEvent.change(screen.getByLabelText('Flow direction'), { target: { value: 'rtl' } })
    enter(screen.getByRole('textbox', { name: /Note for Make a diagram/ }), 'שלב אחרי שלב')
    await waitFor(() => expect(saved[1]).toMatchObject({ note: 'שלב אחרי שלב', options: { language: 'he', direction: 'rtl' } }))
    expect(saved[0]).toMatchObject({ note: '', kind: 'add_image', options: null })
    noDialog()
  })

  it('drops pending diagram options when the first note text changes its type during creation', async () => {
    let send
    marksApi.create.mockImplementationOnce((...args) => new Promise((resolve) => { send = () => resolve(create(...args)) }))
    await show()
    click('Make a diagram on post 2')
    review(1, 2)
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'he' } })
    fireEvent.change(screen.getByLabelText('1 · Whole post'), { target: { value: 'note' } })
    enter(screen.getByRole('textbox', { name: /Note for My note/ }), 'Only the text')
    await waitFor(() => expect(marksApi.create).toHaveBeenCalledOnce())
    expect(marksApi.update).not.toHaveBeenCalled()
    await act(async () => send())
    await waitFor(() => expect(saved[0]).toMatchObject({ kind: 'note', note: 'Only the text', options: null }))
    expect(marksApi.update).toHaveBeenCalledOnce()
  })

  it('sends just the changed kind of an existing embed mark and clears only it', async () => {
    const embed = row({ id: 'm9', target: 'embed', quote: EMBED, kind: 'note', note: 'old' })
    await show([embed])
    review(1)
    expect(options('1 · Embedded post')).toEqual(['remove', 'note'])
    fireEvent.change(screen.getByLabelText('1 · Embedded post'), { target: { value: 'remove' } })
    await waitFor(() => expect(marksApi.update).toHaveBeenCalledWith('d1', 'm9', { kind: 'remove' }))
    click('Clear Remove it · Embedded post · request 1')
    await waitFor(() => expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['m9'], 'dismissed'))
    noDialog()
  })

  it('edits only the direction of a saved image diagram', async () => {
    await show([row({ id: 'm5', target: 'image', quote: A, kind: 'diagram', options: { language: 'en', direction: 'ttb' } })])
    review(1)
    expect(screen.getByLabelText('Language')).toHaveValue('en')
    expect(screen.getByLabelText('Flow direction')).toHaveValue('ttb')
    fireEvent.change(screen.getByLabelText('Flow direction'), { target: { value: 'ltr' } })
    await waitFor(() => expect(marksApi.update).toHaveBeenCalledWith('d1', 'm5', { options: { language: 'en', direction: 'ltr' } }))
  })

  it('names stale targets without marking a replacement or loading a missing image', async () => {
    await show([row({ id: 'm7', target: 'image', quote: 'https://example.com/old.png', kind: 'remove' }), row({ id: 'm8', target: 'embed', quote: EMBED + '1', kind: 'remove' })])
    expect(screen.getByText('Image removed')).toBeVisible()
    expect(button('Remove it · image 1 of post 1')).toHaveAttribute('aria-pressed', 'false')
    expect(button('Remove it · embedded post of post 1')).toHaveAttribute('aria-pressed', 'false')
    review(2)
    const listed = screen.getByRole('listitem', { name: /Remove it · Image/ })
    expect(within(listed).getByText('Image removed')).toHaveClass('ui-badge--warning')
    expect(within(listed).queryByRole('img')).toBeNull()
    expect(screen.getByText('Embed changed')).toHaveClass('ui-badge--warning')
  })

  it('adds a custom request only on a target it supports', async () => {
    const id = 'custom:11111111-1111-4111-8111-111111111111'
    setMarkers([{ id, label: 'Check chart', ask: 'Verify the units', targets: ['image'] }])
    await show()
    click('Check chart on image 1 of post 1')
    expect(screen.queryByRole('button', { name: /Check chart on post/ })).toBeNull()
    await waitFor(() => expect(saved[0]).toMatchObject({ target: 'image', quote: A, kind: id }))
    noDialog()
  })

  it('reuses a failed creation id, keeps edits typed during the first POST and retries only that row', async () => {
    let fail
    marksApi.create.mockImplementationOnce(() => new Promise((resolve, reject) => { fail = reject }))
    await show()
    click('Add an image on post 2')
    review(1, 2)
    enter(screen.getByRole('textbox'), 'my first request')
    await waitFor(() => expect(fail).toBeDefined())
    await act(async () => fail(new Error('connection lost')))
    expect(screen.getByDisplayValue('my first request')).toBeInTheDocument()
    click('Retry saving')
    await waitFor(() => expect(saved[0]).toMatchObject({ kind: 'add_image', note: 'my first request' }))
    expect(marksApi.create.mock.calls[1]).toEqual(marksApi.create.mock.calls[0])
    expect(saved).toHaveLength(1)
  })

  it('reconciles an uncertain create with the same ID before clearing it', async () => {
    let deliver
    marksApi.create.mockRejectedValueOnce(new Error('connection lost'))
    marksApi.create.mockImplementationOnce((...args) => new Promise(resolve => { deliver = () => resolve(create(...args)) }))
    await show()
    click('Embed a post on post 2')
    await screen.findByRole('button', { name: 'Retry saving' })
    click('Embed a post on post 2')
    await waitFor(() => expect(deliver).toBeDefined())
    expect(marksApi.create.mock.calls[1]).toEqual(marksApi.create.mock.calls[0])
    expect(marksApi.resolve).not.toHaveBeenCalled()
    await act(async () => deliver())
    expect(marksApi.resolve).toHaveBeenCalledWith('d1', [marksApi.create.mock.calls[0][1].request_id], 'dismissed')
    expect(saved).toEqual([])
    expect(button('Embed a post on post 2')).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps a failed update in view and posts no new marks on retry', async () => {
    marksApi.update.mockRejectedValueOnce(new Error('offline'))
    await show([row({ id: 'm1', target: 'post', quote: '', kind: 'add_image' })])
    review(1)
    enter(screen.getByRole('textbox'), 'remember this')
    click((await screen.findByRole('button', { name: 'Retry saving' })).textContent)
    await waitFor(() => expect(saved[0].note).toBe('remember this'))
    expect(marksApi.update).toHaveBeenCalledTimes(2)
    expect(marksApi.create).not.toHaveBeenCalled()
  })

  it('a tap on a word still marks the words', async () => {
    await show()
    const word = [...document.querySelectorAll('.marked-text [data-start]')].find((span) => span.textContent === 'שתיים')
    fireEvent.click(word)
    await waitFor(() => expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start: 4, end: 9, quote: 'שתיים', kind: 'hebrew' }))
  })
})
