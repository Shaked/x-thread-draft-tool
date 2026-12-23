import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ThreadComposer from '../../src/components/ThreadComposer.jsx'

vi.mock('../../src/components/PostBox', () => ({
  default: ({ post, index, onRemove }) => <button onClick={onRemove}>{`Remove post ${index + 1} (${post.text})`}</button>
}))

afterEach(cleanup)

describe('ThreadComposer with a repeated post id (#914)', () => {
  it('removes only the post that was clicked', async () => {
    const onPostsChange = vi.fn()
    const posts = [{ id: 'same', text: 'one' }, { id: 'same', text: 'two' }]
    render(<ThreadComposer posts={posts} onPostsChange={onPostsChange} />)
    await userEvent.click(screen.getByText('Remove post 1 (one)'))
    expect(onPostsChange).toHaveBeenCalledWith([{ id: 'same', text: 'two' }])
  })
})
