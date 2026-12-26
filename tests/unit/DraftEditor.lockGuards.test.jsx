// #400: the editor's guards around a lock or unlock: pending edits, live checks, an open conflict (split from
// DraftEditor.lockButton.test.jsx for the per-file test-time budget). The swap itself is tested against the server in tests/api/lock-draft.test.js.
// #398 setup: the editor of a locked draft. No key: the unlock screen, no title, no text, no ciphertext. With the key: the plain
// text, a save that seals only the changed post and sends If-Match, and nothing written to IndexedDB.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DraftEditor from '../../src/pages/DraftEditor.jsx'
import { draftsApi, keysApi } from '../../src/utils/api'
import { lock, setUnlocked } from '../../src/utils/privateKeySession'
import { postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { CurrentUserContext } from '../../src/utils/currentUser'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'
import { swapDraft } from '../../src/utils/lockDraft'

vi.mock('../../src/utils/api', () => ({
  draftsApi: { get: vi.fn(), update: vi.fn(), check: vi.fn(), publish: vi.fn(), restoreRevision: vi.fn() },
  keysApi: { get: vi.fn() },
  authApi: { login: vi.fn() }
}))
vi.mock('idb-keyval', () => ({ set: vi.fn(async () => {}), get: vi.fn(async () => undefined), del: vi.fn(async () => {}) }))
// A plain text box per post, so the test types into post 2 only.
vi.mock('../../src/components/ThreadComposer', () => ({
  default: ({ posts, onPostsChange, readOnly }) => posts.map((post, i) => (
    <textarea key={post.id} aria-label={`Post ${i + 1} text`} value={post.text} readOnly={readOnly}
      onChange={(e) => onPostsChange(posts.map((p) => (p.id === post.id ? { ...p, text: e.target.value } : p)))} />
  ))
}))
vi.mock('../../src/components/ShareViewersPanel', () => ({ default: () => null }))
// The History panel reduced to one restore button, so a test can ask for a restore while a swap runs.
vi.mock('../../src/components/HistoryPanel', () => ({
  default: ({ onRestore }) => <button type="button" onClick={() => onRestore(1).catch(() => {})}>Restore revision 1</button>
}))
// #400: the swap itself is tested against the server (tests/api/lock-draft.test.js); here only the editor around it.
vi.mock('../../src/utils/lockDraft', () => ({ swapDraft: vi.fn(async () => ({})) }))

const ID = 'aaaaaaaa-2222-4333-8444-bbbbbbbbbbbb'
let key
let stored

async function makeStored() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  key = { privateKey: pair.privateKey, publicJwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y } }
  const seal = (id, text) => sealJson(key.publicJwk, postInfo(ID, id), { text, embeddedTweet: null })
  stored = {
    id: ID, locked: true, version: 5, is_published: false,
    title: await sealJson(key.publicJwk, titleInfo(ID), 'Secret title'),
    posts: [{ id: 'p1', sealed: await seal('p1', 'first secret'), xlen: 12, images: [] }, { id: 'p2', sealed: await seal('p2', 'second'), xlen: 6, images: [] }]
  }
}

function renderEditor(path = `/draft/${ID}`) {
  return render(
    <CurrentUserContext.Provider value={{ id: 'u1', login: 'owner' }}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <ConfirmProvider>
            <Routes>
              <Route path="/draft/:id" element={<DraftEditor user={{ id: 'u1', login: 'owner' }} />} />
            </Routes>
          </ConfirmProvider>
        </MemoryRouter>
      </ToastProvider>
    </CurrentUserContext.Provider>
  )
}

describe('DraftEditor, guards around a lock or unlock (#400)', () => {
  beforeEach(async () => {
    await makeStored()
    draftsApi.get.mockResolvedValue(structuredClone(stored))
    draftsApi.update.mockImplementation(async (id, body) => ({ ...stored, version: 6, posts: body.posts }))
    keysApi.get.mockResolvedValue(null)
  })

  afterEach(() => {
    lock()
    cleanup()
    vi.clearAllMocks()
  })

  it('#400: edits typed just before the lock are saved before the swap reads the draft', async () => {
    setUnlocked(key)
    const plain = { id: ID, locked: false, version: 4, is_published: false, title: 'Plain title', posts: [{ id: 'p1', text: 'first secret', images: [] }] }
    draftsApi.get.mockResolvedValue(plain)
    draftsApi.update.mockImplementation(async (_id, body) => ({ ...plain, ...body, version: 5 }))
    renderEditor()
    const box = await screen.findByDisplayValue('first secret')
    fireEvent.change(box, { target: { value: 'typed just before the lock' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lock this draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lock' }))
    await waitFor(() => expect(swapDraft).toHaveBeenCalled())
    expect(draftsApi.update).toHaveBeenCalled()
    expect(draftsApi.update.mock.calls[0][1].posts[0].text).toBe('typed just before the lock')
    expect(draftsApi.update.mock.invocationCallOrder[0]).toBeLessThan(swapDraft.mock.invocationCallOrder[0])
  })

  it('#400: no live check starts during the swap, and an answer that lands during it is dropped', async () => {
    setUnlocked(key)
    const plain = { id: ID, locked: false, version: 4, is_published: false, title: 'Plain title', posts: [{ id: 'p1', text: 'first secret', images: [] }] }
    draftsApi.get.mockResolvedValue(plain)
    const visible = (state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    let answer
    draftsApi.check.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    let finish
    swapDraft.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    renderEditor()
    await screen.findByDisplayValue('first secret')
    // A check starts now and stays in flight. The text can be on the page a moment before the editor listens, so the switch repeats.
    await waitFor(() => {
      visible('hidden')
      visible('visible')
      expect(draftsApi.check).toHaveBeenCalledTimes(1)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lock this draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lock' }))
    await waitFor(() => expect(swapDraft).toHaveBeenCalled())
    // The answer lands during the swap: dropped, the title stays.
    await act(async () => answer({ changed: true, draft: { ...plain, version: 9, title: 'From another app' } }))
    expect(screen.getByLabelText('Draft title')).toHaveValue('Plain title')
    // No new check starts during the swap.
    visible('hidden')
    visible('visible')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(draftsApi.check).toHaveBeenCalledTimes(1)
    await act(async () => finish({}))
  })
  it('#400: with a conflict open, the lock says to choose in the banner first and changes nothing', async () => {
    setUnlocked(key)
    const plain = { id: ID, locked: false, version: 4, is_published: false, title: 'Plain title', posts: [{ id: 'p1', text: 'first secret', images: [] }] }
    draftsApi.get.mockResolvedValue(plain)
    draftsApi.update.mockRejectedValueOnce(Object.assign(new Error('stale'), { status: 412, version: 7, draft: { ...plain, version: 7, posts: [{ id: 'p1', text: 'theirs', images: [] }] } }))
    renderEditor()
    fireEvent.change(await screen.findByDisplayValue('first secret'), { target: { value: 'mine' } })
    await screen.findByText(/changed in another app while you were editing/, {}, { timeout: 4000 })
    fireEvent.click(screen.getByRole('button', { name: 'Lock this draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lock' }))
    expect(await screen.findByText(/Choose Keep mine or Show their changes first/)).toBeTruthy()
    expect(swapDraft).not.toHaveBeenCalled()
  })
})
