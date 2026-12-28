import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import DraftList from '../../src/components/DraftList.jsx'
import { draftsApi } from '../../src/utils/api'
import { ViewAsContext } from '../../src/utils/viewAs'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'

vi.mock('../../src/utils/api', () => ({
  draftsApi: { list: vi.fn(), duplicate: vi.fn() }
}))

const alice = { id: 'aaa', login: 'alice' }
const bob = { id: 'bbb', login: 'bob' }
const draft = (title, extra = {}) => ({
  id: title,
  title,
  user_id: alice.id,
  posts: [{ id: 'first', text: `First post of ${title}` }],
  version: 2,
  updated_at: '2026-12-28T00:00:00Z',
  ...extra
})

const library = (user = { ...alice }, viewAs = null) => (
  <ToastProvider>
    <MemoryRouter>
      <ConfirmProvider>
        <ViewAsContext.Provider value={viewAs}>
          <DraftList user={user} />
        </ViewAsContext.Provider>
      </ConfirmProvider>
    </MemoryRouter>
  </ToastProvider>
)

const panel = () => screen.queryByRole('complementary', { name: 'Continue writing' })
const show = (drafts, published = []) => {
  draftsApi.list.mockImplementation(async (isPublished) => isPublished ? published : drafts)
  return render(library())
}

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('Thread library', () => {
  it('omits private fields even when a locked row unexpectedly contains a title, marks and a photo', async () => {
    const locked = draft('Private title', {
      id: 'locked',
      locked: true,
      mark_count: 3,
      posts: [{ text: 'Private words', images: ['/api/images/aaa/eee/private.png'] }]
    })
    const { container } = show([locked, draft('Other owner', { user_id: bob.id })])
    expect(await screen.findByRole('link', { name: 'Locked draft' })).toHaveAttribute('href', '/draft/locked')
    expect(screen.getByRole('button', { name: 'Duplicate draft' })).toHaveAttribute('aria-disabled', 'true')
    expect(panel()).toBeNull()
    expect(container.textContent).not.toMatch(/Other owner|Private title|Private words|3 marks/)
    expect(container.querySelector('img')).toBeNull()
  })

  it('uses only the first eligible draft and an owner image path without query parameters', async () => {
    const image = `${window.location.origin}/api/images/aaa/eee/pic.png?exp=1&sig=private`
    show([
      draft('First', { locked: true }),
      draft('Second', { posts: [{ text: 'מילים בעברית', images: [{ url: image }] }] }),
      draft('Third')
    ], [draft('Published')])
    await screen.findByRole('link', { name: 'Third' })
    expect(within(panel()).getByRole('heading', { name: 'Second' })).toHaveAttribute('dir', 'auto')
    expect(within(panel()).getByText('מילים בעברית')).toHaveAttribute('dir', 'auto')
    expect(within(panel()).getByRole('link', { name: 'Open draft' })).toHaveAttribute('href', '/draft/Second')
    expect(panel().querySelector('img')).toHaveAttribute('src', '/api/images/aaa/eee/pic.png')
    expect(panel()).not.toHaveTextContent('Third')
    fireEvent.click(screen.getByRole('tab', { name: 'Published (1)' }))
    expect(screen.getByRole('link', { name: 'Published' })).toBeVisible()
    expect(panel()).toBeNull()
  })

  it.each(['https://other.example/api/images/aaa/bbb/photo.png', '/api/images/bbb/eee/photo.png', '/api/images/aaa/../photo.png'])(
    'does not fetch a thumbnail from %s',
    async (url) => {
      show([draft('Preview', { posts: [{ text: 'Visible words', images: [url] }] })])
      await screen.findByText('Visible words')
      expect(panel().querySelector('img')).toBeNull()
    }
  )

  it('shows only counts while viewing as another account', async () => {
    draftsApi.list.mockResolvedValue([draft('Hidden title', { post_count: 6 })])
    const { container } = render(library(alice, { user_id: 'aaa', login: 'alice' }))
    expect(await screen.findByText('Private draft')).toBeVisible()
    expect(screen.getByText('6 posts')).toBeVisible()
    expect(container.textContent).not.toContain('Hidden title')
    expect(screen.queryByRole('link', { name: 'Private draft' })).toBeNull()
    expect(panel()).toBeNull()
  })

  it('keeps the editor chosen during duplication and restores the current tab after another route', async () => {
    const user = { ...alice }
    const pending = Promise.withResolvers()
    draftsApi.duplicate.mockReturnValueOnce(pending.promise)
    draftsApi.list.mockImplementation(async published => [draft(published ? 'Posted' : 'Open me')])
    render(
      <ToastProvider>
        <MemoryRouter>
          <ConfirmProvider>
            <Routes>
              <Route path="/" element={<><DraftList user={user} /><Link to="/about">Read about</Link></>} />
              <Route path="/draft/Open me" element={<Link to="/">Chosen editor</Link>} />
              <Route path="/draft/copy" element={<div>Unexpected copy</div>} />
              <Route path="/about" element={<Link to="/">Go home</Link>} />
            </Routes>
          </ConfirmProvider>
        </MemoryRouter>
      </ToastProvider>
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate draft' }))
    expect(draftsApi.duplicate).toHaveBeenCalledWith('Open me')
    fireEvent.click(screen.getByRole('link', { name: 'Open me' }))
    await screen.findByText('Chosen editor')
    await act(async () => pending.resolve(draft('copy')))
    fireEvent.click(screen.getByText('Chosen editor'))
    expect(await screen.findByRole('link', { name: 'Open me' })).toHaveFocus()
    fireEvent.click(screen.getByRole('tab', { name: 'Published (1)' }))
    fireEvent.click(screen.getByText('Read about'))
    fireEvent.click(screen.getByText('Go home'))
    expect(await screen.findByRole('link', { name: 'Posted' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Published (1)' })).toHaveAttribute('aria-selected', 'true')
  })

  it('discards a late result after an account change and clears the previous rows before loading', async () => {
    const late = Promise.withResolvers()
    draftsApi.list.mockImplementation((published) => published ? Promise.resolve([]) : late.promise)
    const { rerender } = render(library())
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    draftsApi.list.mockImplementation(async (published) => published ? [] : [draft('Bob', { user_id: bob.id })])
    rerender(library(bob))
    await screen.findByText('First post of Bob')
    await act(async () => late.resolve([draft('Alice')]))
    expect(screen.queryByText('First post of Alice')).toBeNull()
    expect(panel()).toHaveTextContent('First post of Bob')
    draftsApi.list.mockImplementation(async () => [])
    rerender(library())
    expect(screen.queryByText('First post of Bob')).toBeNull()
    expect(await screen.findByText('No drafts yet')).toBeVisible()
  })
})
