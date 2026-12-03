// #400: the editor around "Lock this draft" / "Unlock this draft" (split from DraftEditor.locked.test.jsx for the per-file
// test-time budget). The swap itself is tested against the server in tests/api/lock-draft.test.js.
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

describe('DraftEditor, lock and unlock (#400)', () => {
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

  it('#400: "Lock this draft" on a normal draft locks it and the editor reopens it locked, from the key in this tab', async () => {
    setUnlocked(key)
    const plain = { id: ID, locked: false, version: 4, is_published: false, title: 'Plain title', posts: [{ id: 'p1', text: 'first secret', images: [] }] }
    draftsApi.get.mockResolvedValueOnce(plain)
    renderEditor()
    await screen.findByDisplayValue('first secret')
    fireEvent.click(screen.getByRole('button', { name: 'Lock this draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lock' }))
    await waitFor(() => expect(swapDraft).toHaveBeenCalledWith(ID, true, key))
    // Reloaded: the server now sends the sealed draft, opened with the key; the lock control turns into "Unlock this draft".
    expect(await screen.findByRole('button', { name: 'Unlock this draft' })).toBeTruthy()
    expect(screen.getByDisplayValue('Secret title')).toBeTruthy()
    expect(draftsApi.get).toHaveBeenCalledTimes(2)
  })

  it('#400: while the swap runs the editor takes no edit (title disabled, posts read-only), so the reload drops nothing', async () => {
    setUnlocked(key)
    const plain = { id: ID, locked: false, version: 4, is_published: false, title: 'Plain title', posts: [{ id: 'p1', text: 'first secret', images: [] }] }
    draftsApi.get.mockResolvedValue(plain)
    let finish
    swapDraft.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    renderEditor()
    await screen.findByDisplayValue('first secret')
    fireEvent.click(screen.getByRole('button', { name: 'Lock this draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lock' }))
    await waitFor(() => expect(swapDraft).toHaveBeenCalled())
    expect(screen.getByLabelText('Draft title')).toBeDisabled()
    expect(screen.getByLabelText('Post 1 text')).toHaveAttribute('readonly')
    // No restore, no publish while it runs: each would change the draft the reload is about to replace.
    fireEvent.click(screen.getByRole('button', { name: 'Restore revision 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(draftsApi.restoreRevision).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Publish this draft?' })).toBeNull()
    await act(async () => finish({}))
    await waitFor(() => expect(screen.getByLabelText('Draft title')).not.toBeDisabled())
  })

  it('#400: a save still in flight lands before the swap starts, even when the text went back to the saved one', async () => {
    setUnlocked(key)
    const plain = { id: ID, locked: false, version: 4, is_published: false, title: 'Plain title', posts: [{ id: 'p1', text: 'first secret', images: [] }] }
    draftsApi.get.mockResolvedValue(plain)
    let land
    draftsApi.update.mockImplementationOnce(() => new Promise((resolve) => { land = () => resolve({ ...plain, version: 5 }) }))
    renderEditor()
    const box = await screen.findByDisplayValue('first secret')
    fireEvent.change(box, { target: { value: 'an edit in between' } })
    await waitFor(() => expect(draftsApi.update).toHaveBeenCalled(), { timeout: 4000 })
    fireEvent.change(screen.getByLabelText('Post 1 text'), { target: { value: 'first secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lock this draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Lock' }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(swapDraft).not.toHaveBeenCalled()
    await act(async () => land())
    await waitFor(() => expect(swapDraft).toHaveBeenCalled())
  })
})
