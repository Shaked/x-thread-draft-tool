// Mark mode's images, embedded post and requests (docs/plans/mark-media.md 3.1 to 3.3, #1147), with the real marks store and toasts: what shows,
// what each dialog sends, and how the marks list shows a mark on an image, the embedded post or a whole post.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import MarkView from '../../src/components/MarkView.jsx'
import { kindOptions } from '../../src/components/MediaMarkDialog.jsx'
import { MarksProvider } from '../../src/utils/marksContext.js'
import { ToastProvider, useToast } from '../../src/ui/Toast.jsx'
import { marksApi } from '../../src/utils/api'

vi.mock('../../src/utils/api', () => ({
  marksApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), resolve: vi.fn() }
}))
vi.mock('../../src/components/TweetEmbed', () => ({ default: ({ url }) => <p>Embedded {url}</p> }))

afterEach(() => {
  cleanup()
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

async function show(marks = [], props = {}) {
  marksApi.list.mockResolvedValue({ changed: true, marks, etag: '"1.a"' })
  render(
    <ToastProvider>
      <Screen {...props} />
    </ToastProvider>
  )
  await waitFor(() => expect(marksApi.list).toHaveBeenCalled())
}
const dialog = (name) => screen.findByRole('dialog', { name })
const click = (name) => fireEvent.click(screen.getByRole('button', { name }))

describe('mark mode with media (the mark_media flag)', () => {
  beforeEach(() => {
    marksApi.list.mockReset()
  })

  it('shows nothing of the media without the flag', async () => {
    await show([], { media: false })
    expect(screen.queryByRole('button', { name: /Mark image/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Add request/ })).toBeNull()
    expect(screen.queryByText(`Embedded ${EMBED}`)).toBeNull()
  })

  it('shows each image as a button, the embedded post, "Mark embedded post", and "Add request" on every post', async () => {
    await show()
    expect(screen.getByRole('list', { name: 'Images of post 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark image 1 of post 1' })).toHaveAttribute('aria-haspopup', 'dialog')
    expect(screen.getByRole('button', { name: 'Mark image 2 of post 1' }).querySelector('img')).toHaveAttribute('src', B)
    expect(await screen.findByText(`Embedded ${EMBED}`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark embedded post of post 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add request to post 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add request to post 2' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Images of post 2' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark embedded post of post 2' })).toBeNull()
  })

  it('an image: the dialog offers a note, removal or a diagram, and Save sends the image by its address', async () => {
    marksApi.create.mockImplementation(async (draftId, spec) => row({ id: 'm2', target: 'image', quote: spec.image, kind: spec.kind, note: spec.note }))
    await show()
    click('Mark image 2 of post 1')
    const box = await dialog('Mark image')
    expect(within(box).getByRole('img', { name: 'The image' })).toHaveAttribute('src', B)
    const group = within(box).getByRole('group', { name: 'What should the AI do?' })
    expect(within(group).getAllByRole('radio').map((radio) => radio.closest('label').textContent)).toEqual(['My note', 'Remove it', 'Make a diagram'])
    expect(within(group).getByRole('radio', { name: 'My note' }).checked).toBe(true)
    fireEvent.click(within(group).getByRole('radio', { name: 'Remove it' }))
    fireEvent.click(within(box).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', target: 'image', image: B, kind: 'remove', note: '' })
    expect(screen.getByRole('button', { name: 'Image 2 of post 1, marked: Remove it' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove, Remove it: Image 2' })).toBeInTheDocument()
    expect(document.querySelector('mark')).toBeNull()
  })

  it('a note on an image waits for the note, as on words', async () => {
    await show()
    click('Mark image 1 of post 1')
    const box = await dialog('Mark image')
    expect(within(box).getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(within(box).getByRole('button', { name: 'Save' }))
    expect(marksApi.create).not.toHaveBeenCalled()
    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(marksApi.create).not.toHaveBeenCalled()
  })

  it('a request: the requests come first and "My note" last; a diagram takes its words\' language and its direction', async () => {
    marksApi.create.mockImplementation(async (draftId, spec) => row({ id: 'm3', target: 'post', quote: '', kind: spec.kind, note: spec.note, options: spec.options ?? null }))
    await show()
    click('Add request to post 2')
    const box = await dialog('Request')
    const group = within(box).getByRole('group', { name: 'What should the AI do?' })
    expect(within(group).getAllByRole('radio').map((radio) => radio.closest('label').textContent)).toEqual(['Add an image', 'Embed a post', 'Find in my X posts', 'Make a diagram', 'My note'])
    expect(within(group).getByRole('radio', { name: 'Add an image' }).checked).toBe(true)
    expect(within(box).queryByRole('group', { name: 'Words in' })).toBeNull()
    fireEvent.click(within(group).getByRole('radio', { name: 'Make a diagram' }))
    const words = within(box).getByRole('group', { name: 'Words in' })
    expect(within(words).getByRole('radio', { name: "The post's" }).checked).toBe(true)
    fireEvent.click(within(words).getByRole('radio', { name: 'Hebrew' }))
    const direction = within(box).getByLabelText('Flow direction')
    expect(direction.value).toBe('reading')
    fireEvent.change(direction, { target: { value: 'rtl' } })
    fireEvent.change(within(box).getByLabelText('Note'), { target: { value: 'שלב אחרי שלב' } })
    fireEvent.click(within(box).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p2', target: 'post', kind: 'diagram', note: 'שלב אחרי שלב', options: { language: 'he', direction: 'rtl' } })
    expect(screen.getByRole('button', { name: 'Diagram, Make a diagram: Whole post' })).toHaveAccessibleDescription('שלב אחרי שלב')
  })

  it('the embedded post: "Mark embedded post" opens its mark; Save sends only what changed, and Remove mark clears it', async () => {
    const embedMark = row({ id: 'm9', target: 'embed', quote: EMBED, kind: 'note', note: 'old' })
    marksApi.update.mockImplementation(async (draftId, id, body) => ({ ...embedMark, ...body }))
    marksApi.resolve.mockResolvedValue({ resolved: ['m9'] })
    await show([embedMark])
    expect(screen.getByRole('button', { name: 'Note, My note: Embedded post' })).toBeInTheDocument()
    click('Mark embedded post of post 1')
    let box = await dialog('Mark embedded post')
    expect(within(box).getByText(EMBED)).toHaveAttribute('dir', 'ltr')
    expect(within(box).getByRole('group', { name: 'What should the AI do?' }).querySelectorAll('input')).toHaveLength(2)
    fireEvent.click(within(box).getByRole('radio', { name: 'Remove it' }))
    fireEvent.click(within(box).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(marksApi.update).toHaveBeenCalledWith('d1', 'm9', { kind: 'remove' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    click('Remove, Remove it: Embedded post')
    box = await dialog('Mark embedded post')
    fireEvent.click(within(box).getByRole('button', { name: 'Remove mark' }))
    await waitFor(() => expect(marksApi.resolve).toHaveBeenCalledWith('d1', ['m9']))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Embedded post$/ })).toBeNull())
  })

  it('a diagram mark keeps its options until they change, and sends them when they do', async () => {
    const diagram = row({ id: 'm5', target: 'image', quote: A, kind: 'diagram', options: { language: 'en', direction: 'ttb' } })
    marksApi.update.mockImplementation(async (draftId, id, body) => ({ ...diagram, ...body }))
    await show([diagram])
    click('Image 1 of post 1, marked: Make a diagram')
    const box = await dialog('Mark image')
    expect(within(box).getByRole('radio', { name: 'English' }).checked).toBe(true)
    expect(within(box).getByLabelText('Flow direction').value).toBe('ttb')
    fireEvent.change(within(box).getByLabelText('Flow direction'), { target: { value: 'ltr' } })
    fireEvent.click(within(box).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(marksApi.update).toHaveBeenCalledWith('d1', 'm5', { options: { language: 'en', direction: 'ltr' } }))
  })

  it('a mark on an image the post no longer holds: "Image removed" in the list, and the dialog says the image is gone', async () => {
    await show([row({ id: 'm7', target: 'image', quote: 'https://example.com/old.png', kind: 'remove' })])
    const listed = screen.getByRole('button', { name: 'Remove, Remove it: Image' })
    expect(within(listed).getByText('Image removed')).toHaveClass('ui-badge--warning')
    fireEvent.click(listed)
    const box = await dialog('Mark image')
    expect(within(box).getByText('This image is no longer in the post.')).toBeInTheDocument()
    expect(within(box).queryByRole('img')).toBeNull()
  })

  it('a tap on a word still marks the words', async () => {
    marksApi.create.mockImplementation(async (draftId, spec) => row({ id: 'm8', target: 'text', ...spec }))
    await show()
    const word = [...document.querySelectorAll('.marked-text [data-start]')].find((span) => span.textContent === 'שתיים')
    fireEvent.click(word)
    await waitFor(() => expect(marksApi.create).toHaveBeenCalledWith('d1', { post_id: 'p1', start: 4, end: 9, quote: 'שתיים', kind: 'hebrew' }))
  })
})

describe('kindOptions', () => {
  it('lists the kinds of each target', () => {
    expect(kindOptions('image').map((option) => option.value)).toEqual(['note', 'remove', 'diagram'])
    expect(kindOptions('embed').map((option) => option.value)).toEqual(['note', 'remove'])
    expect(kindOptions('post').map((option) => option.value)).toEqual(['add_image', 'add_embed', 'find_mine', 'diagram', 'note'])
  })
})
