import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import PostBox from '../../src/components/PostBox.jsx'
import { ToastProvider } from '../../src/ui/Toast.jsx'

const LONG = 'a'.repeat(281)
const renderPost = (post, onChange = () => {}, draft = 'd1') =>
  render(
    <MemoryRouter initialEntries={[`/draft/${draft}`]}>
      <ToastProvider>
        <Routes><Route path="/draft/:id" element={<PostBox post={post} index={0} totalPosts={1} onChange={onChange} onRemove={() => {}} />} /></Routes>
      </ToastProvider>
    </MemoryRouter>
  )

describe('#719 notice for a post over 280', () => {
  afterEach(() => { cleanup(); localStorage.clear() })

  it('is not shown at 280 or less', () => {
    renderPost({ id: 'p1', text: 'a'.repeat(280), images: [], embeddedTweet: null })
    expect(screen.queryByText(/Show more/)).toBeNull()
  })

  it('is shown over 280, never disables the text, and Keep removes it for that post for good', async () => {
    const user = userEvent.setup()
    const post = { id: 'p-keep', text: LONG, images: [], embeddedTweet: null }
    const { unmount } = renderPost(post)
    expect(screen.getByText(/X shows this post with Show more, and only Premium accounts can post it/)).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Post 1 text' }).readOnly).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    expect(screen.queryByText(/Show more/)).toBeNull()
    unmount()
    renderPost(post)
    expect(screen.queryByText(/Show more/)).toBeNull()
  })

  it('Shorten hides it and moves the cursor into the text', async () => {
    const user = userEvent.setup()
    renderPost({ id: 'p-shorten', text: LONG, images: [], embeddedTweet: null })
    await user.click(screen.getByRole('button', { name: 'Shorten' }))
    expect(screen.queryByText(/Show more/)).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Post 1 text' }))
  })

  it('another post is asked on its own', async () => {
    const user = userEvent.setup()
    renderPost({ id: 'p-one', text: LONG, images: [], embeddedTweet: null })
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    cleanup()
    renderPost({ id: 'p-two', text: LONG, images: [], embeddedTweet: null })
    expect(screen.getByText(/Show more/)).toBeTruthy()
  })

  it('the same post id in another draft is asked on its own', async () => {
    const user = userEvent.setup()
    const post = { id: 'intro', text: LONG, images: [], embeddedTweet: null }
    renderPost(post, () => {}, 'draft-a')
    await user.click(screen.getByRole('button', { name: 'Keep' }))
    cleanup()
    renderPost(post, () => {}, 'draft-b')
    expect(screen.getByText(/Show more/)).toBeTruthy()
  })
})
