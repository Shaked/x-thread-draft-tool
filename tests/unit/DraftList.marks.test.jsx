// docs/plans/draft-marks.md Task 8: the draft list shows a badge with the number of open marks of a draft. `mark_count` is in the list
// only while the marks flag is on; a row with 0 marks, or with no count, shows nothing.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import DraftList from '../../src/components/DraftList.jsx'
import { draftsApi } from '../../src/utils/api'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'

vi.mock('../../src/utils/api', () => ({
  draftsApi: { list: vi.fn(), create: vi.fn(), remove: vi.fn(), duplicate: vi.fn() }
}))

const USER = { id: 'u-1', login: 'alice' }
const row = (id, title, extra = {}) => ({ id, title, posts: [{ id: 'p1', text: 'x' }], version: 1, updated_at: '2026-12-19T10:00:00Z', ...extra })

function show(drafts) {
  draftsApi.list.mockImplementation(async (published) => (published ? [] : drafts))
  return render(
    <ToastProvider>
      <MemoryRouter>
        <ConfirmProvider>
          <DraftList user={USER} />
        </ConfirmProvider>
      </MemoryRouter>
    </ToastProvider>
  )
}

const rowOf = (title) => screen.getByRole('link', { name: title }).closest('li')

describe('DraftList mark counts', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows "<n> marks" on a row with marks, "1 mark" for one, and nothing for 0 or no count', async () => {
    show([row('d1', 'Three marks', { mark_count: 3 }), row('d2', 'One mark', { mark_count: 1 }), row('d3', 'No marks', { mark_count: 0 }), row('d4', 'Flag off')])
    await screen.findByRole('link', { name: 'Three marks' })
    expect(within(rowOf('Three marks')).getByText('3 marks')).toHaveClass('ui-badge')
    expect(within(rowOf('One mark')).getByText('1 mark')).toHaveClass('ui-badge')
    for (const title of ['No marks', 'Flag off']) {
      expect(within(rowOf(title)).queryByText(/^\d+ marks?$/)).toBeNull()
      expect(rowOf(title).querySelector('.ui-badge')).toBeNull()
    }
  })

  it('keeps the badge out of the row link, so the link is still named by the title alone', async () => {
    show([row('d1', 'Marked thread', { mark_count: 2 })])
    const link = await screen.findByRole('link', { name: 'Marked thread' })
    expect(link).not.toHaveTextContent('2 marks')
    expect(within(rowOf('Marked thread')).getByText('2 marks')).toBeVisible()
  })
})
