import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ThreadComposer from '../../src/components/ThreadComposer.jsx'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ViewAsContext } from '../../src/utils/viewAs.js'

const posts = [{ id: 'a', text: 'First', images: [] }, { id: 'b', text: 'שני', images: [] }]
const button = (name) => screen.getByRole('button', { name })
const file = new File(['test'], 'test.png', { type: 'image/png' })

function compose({ readOnly = false, viewAs = null, initial = posts } = {}) {
  const save = vi.fn()
  const tree = (items) => (
    <MemoryRouter>
      <ToastProvider>
        <ViewAsContext.Provider value={viewAs}>
          <ThreadComposer posts={items} readOnly={readOnly} onPostsChange={save} />
        </ViewAsContext.Provider>
      </ToastProvider>
    </MemoryRouter>
  )
  const { container, rerender } = render(tree(initial))
  return { save, container, update: (items) => rerender(tree(items)) }
}

beforeEach(() => {
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('post focus', () => {
  it('keeps the same fields and selection without saving a view change', () => {
    const { save } = compose()
    const first = screen.getByLabelText('Post 1 text')
    const second = screen.getByLabelText('Post 2 text')
    first.setSelectionRange(1, 3, 'backward')
    fireEvent.click(button('Focus post 1'))
    expect(first).toBeVisible()
    expect(second).not.toBeVisible()
    fireEvent.click(button('Next post'))
    expect(second).toBeVisible()
    expect(first).not.toBeVisible()
    fireEvent.click(button('Previous post'))
    fireEvent.click(button('Return to draft'))
    expect(screen.getByLabelText('Post 1 text')).toBe(first)
    expect(screen.getByLabelText('Post 2 text')).toBe(second)
    expect([first.selectionStart, first.selectionEnd, first.selectionDirection]).toEqual([1, 3, 'backward'])
    expect(save).not.toHaveBeenCalled()
  })

  it('follows the focused id when another edit reorders posts and writes to its new position', () => {
    const { save, update } = compose()
    const first = screen.getByLabelText('Post 1 text')
    fireEvent.click(button('Focus post 1'))
    update([posts[1], posts[0]])
    expect(screen.getByLabelText('Post 2 text')).toBe(first)
    expect(first).toBeVisible()
    expect(button('Next post')).toBeDisabled()
    fireEvent.change(first, { target: { value: 'Changed' } })
    expect(save).toHaveBeenCalledExactlyOnceWith([posts[1], { ...posts[0], text: 'Changed' }])
    update([posts[1]])
    expect(screen.getByRole('heading', { name: 'Compose thread' })).toBeInTheDocument()
    expect(screen.getByLabelText('Post 1 text')).toHaveValue('שני')
  })

  it.each([{ readOnly: true }, { viewAs: { login: 'reviewer' } }])('keeps editing unavailable for %o', (props) => {
    const { save, container } = compose(props)
    expect(screen.queryByRole('navigation', { name: 'Post outline' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Focus post|Drag to reorder/ })).toBeNull()
    const field = screen.getByLabelText('Post 1 text')
    expect(field).toHaveAttribute('readonly')
    const dataTransfer = { types: ['Files'], files: [file] }
    fireEvent.dragEnter(field, { dataTransfer })
    expect(container.querySelector('.image-upload-area')).toBeNull()
    fireEvent.drop(field, { dataTransfer })
    expect(save).not.toHaveBeenCalled()
  })

  it('ignores text drags and refuses a fifth image', () => {
    const images = Array(4).fill('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7')
    const { save, container } = compose({ initial: [{ ...posts[0], images }, posts[1]] })
    expect(screen.getAllByRole('button', { name: 'Add image' })[0]).toBeDisabled()
    const field = screen.getByLabelText('Post 1 text')
    fireEvent.dragEnter(field, { dataTransfer: { types: ['Files'], files: [file] } })
    fireEvent.dragEnter(screen.getByLabelText('Post 2 text'), { dataTransfer: { types: ['text/plain'], files: [] } })
    expect(container.querySelector('.image-upload-area')).toBeNull()
    fireEvent.drop(field, { dataTransfer: { types: ['Files'], files: [file] } })
    expect(screen.getByRole('alert')).toHaveTextContent('This post already has 4 images, the most X allows.')
    expect(screen.queryByRole('button', { name: /^Add the first|^Add anyway/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })
})
