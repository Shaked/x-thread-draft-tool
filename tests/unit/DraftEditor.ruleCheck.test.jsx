import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DraftEditor from '../../src/pages/DraftEditor.jsx'
import { draftsApi } from '../../src/utils/api'
import { CurrentUserContext } from '../../src/utils/currentUser'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'
import { ToastProvider } from '../../src/ui/Toast.jsx'

// Where the editor offers "Check rules" (#1053 Task 7).
vi.mock('../../src/utils/api', () => ({ draftsApi: { get: vi.fn(), update: vi.fn(), check: vi.fn() }, keysApi: { get: vi.fn() }, authApi: { login: vi.fn() } }))
const kept = vi.hoisted(() => ({ draft: undefined }))
vi.mock('idb-keyval', () => ({ set: vi.fn(async () => {}), get: vi.fn(async (key) => (key.endsWith('-mine') ? undefined : kept.draft)), del: vi.fn(async () => {}) }))
vi.mock('../../src/components/ThreadComposer', () => ({ default: () => <p>posts</p> }))
vi.mock('../../src/components/ShareViewersPanel', () => ({ default: () => null }))

const USER = { id: 'u1', login: 'owner', flags: { writing_rules: 'on' } }
const DRAFT = { id: 'd1', title: 'T', version: 1, is_published: false, posts: [{ id: 'p1', text: 'a', images: [] }] }
const button = () => screen.queryByRole('button', { name: 'Check rules' })

async function open() {
  render(
    <CurrentUserContext.Provider value={USER}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/draft/d1']}>
          <ConfirmProvider><Routes><Route path="/draft/:id" element={<DraftEditor user={USER} />} /></Routes></ConfirmProvider>
        </MemoryRouter>
      </ToastProvider>
    </CurrentUserContext.Provider>
  )
  await screen.findByText('posts')
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it('offers the check on a draft, and not on a published one or on the offline copy', async () => {
  draftsApi.get.mockResolvedValue(DRAFT)
  await open()
  expect(button()).toBeInTheDocument()
  cleanup()
  draftsApi.get.mockResolvedValue({ ...DRAFT, is_published: true })
  await open()
  expect(button()).toBeNull()
  cleanup()
  kept.draft = DRAFT
  draftsApi.get.mockRejectedValue(new Error('offline'))
  await open()
  expect(button()).toBeNull()
})
