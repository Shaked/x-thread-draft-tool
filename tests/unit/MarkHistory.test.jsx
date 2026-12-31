import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import MarkHistory from '../../src/components/MarkHistory.jsx'
import { MarksContext } from '../../src/utils/marksContext.js'
import { marksApi } from '../../src/utils/api'

vi.mock('../../src/utils/api', () => ({ marksApi: { history: vi.fn() } }))
afterEach(cleanup)

const closed = (over) => ({ id: 'm1', closed_as: 'dismissed', post_id: 'p1', post_index: null, target: 'post', kind: 'add_image', note: '', options: null, place: 'gone', quote: null, image_index: null, created_at: '2026-12-30T10:00:00.000Z', closed_at: '2026-12-30T10:00:00.000Z', ...over })
async function show(mark, posts = []) {
  marksApi.history.mockResolvedValue({ marks: [mark], more: false })
  render(<MarksContext.Provider value={{ draftId: 'd1', posts, marks: [] }}><MarkHistory close={() => {}} /></MarksContext.Provider>)
  return screen.findByRole('listitem')
}

describe('the history of cleared marks', () => {
  it.each([['post', 'No posts in this draft'], ['image', 'No images in this draft'], ['embed', 'No embedded posts in this draft']])('says there is no new place for a %s mark in an empty draft', async (target, words) => {
    expect(await show(closed({ target }))).toHaveTextContent(words)
  })

  it('does not call the post of an old image mark removed when its place was not saved', async () => {
    const row = await show(closed({ target: 'image', post_id: null, place: 'unknown', kind: 'remove' }))
    expect(row).toHaveTextContent('Post not saved')
    expect(row).toHaveTextContent('The old place was not saved')
  })

  it('keeps the keyboard focus in the list when older marks load', async () => {
    marksApi.history.mockResolvedValue({ marks: [closed()], more: true })
    render(<MarksContext.Provider value={{ draftId: 'd1', posts: [], marks: [] }}><MarkHistory close={() => {}} /></MarksContext.Provider>)
    fireEvent.click(await screen.findByRole('button', { name: 'Show older marks' }))
    expect(screen.getByRole('group', { name: 'Cleared marks' })).toHaveFocus()
    await screen.findByRole('button', { name: 'Show older marks' })
  })

  it('says when the words moved, before the mark is opened again', async () => {
    expect(await show(closed({ target: 'text', kind: 'shorter', place: 'moved', post_index: 1, quote: 'the' }))).toHaveTextContent('The words moved. Check the place after you reopen.')
  })
})
