// #398: the editor of a locked draft. No key: the unlock screen, no title, no text, no ciphertext. With the key: the plain
// text, a save that seals only the changed post and sends If-Match, and nothing written to IndexedDB.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DraftEditor from '../../src/pages/DraftEditor.jsx'
import { draftsApi, keysApi } from '../../src/utils/api'
import { set as idbSet } from 'idb-keyval'
import { lock, setUnlocked } from '../../src/utils/privateKeySession'
import { openJson, postInfo, sealJson, titleInfo } from '../../src/utils/sealedBox.js'
import { CurrentUserContext } from '../../src/utils/currentUser'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'
import { swapDraft } from '../../src/utils/lockDraft'

vi.mock('../../src/utils/api', () => ({
  draftsApi: { get: vi.fn(), update: vi.fn(), check: vi.fn() },
  keysApi: { get: vi.fn() },
  authApi: { login: vi.fn() }
}))
vi.mock('idb-keyval', () => ({ set: vi.fn(async () => {}), get: vi.fn(async () => undefined), del: vi.fn(async () => {}) }))
// A plain text box per post, so the test types into post 2 only.
vi.mock('../../src/components/ThreadComposer', () => ({
  default: ({ posts, onPostsChange }) => posts.map((post, i) => (
    <textarea key={post.id} aria-label={`Post ${i + 1} text`} value={post.text}
      onChange={(e) => onPostsChange(posts.map((p) => (p.id === post.id ? { ...p, text: e.target.value } : p)))} />
  ))
}))
vi.mock('../../src/components/ShareViewersPanel', () => ({ default: () => null }))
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

describe('DraftEditor, locked draft', () => {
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

  it('without a key shows the unlock screen and none of the draft', async () => {
    keysApi.get.mockResolvedValue({ public_key: key.publicJwk })
    renderEditor()
    await screen.findByText('This draft is locked')
    expect(await screen.findByLabelText('Passphrase')).toBeTruthy()
    expect(document.body.textContent).not.toContain(stored.posts[0].sealed.c.slice(0, 12))
    expect(screen.queryByLabelText('Draft title')).toBeNull()
    expect(idbSet).not.toHaveBeenCalled()
  })

  it('with the key: plain text, the lock sentence, a save that seals only the changed post, and no storage write', async () => {
    setUnlocked(key)
    renderEditor()
    const title = await screen.findByLabelText('Draft title')
    expect(title.value).toBe('Secret title')
    expect(screen.getByLabelText('Post 1 text').value).toBe('first secret')
    expect(screen.getByText(/Locked: your browser encrypts this draft/)).toBeTruthy()
    // Part 2: History works for a locked draft.
    expect(screen.getByRole('button', { name: 'History' }).getAttribute('aria-disabled')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText(/only your passphrase or recovery code can open/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Post 2 text'), { target: { value: 'second, edited' } })
    await waitFor(() => expect(draftsApi.update).toHaveBeenCalledTimes(1), { timeout: 3000 })
    const [id, body, version] = draftsApi.update.mock.calls[0]
    expect(id).toBe(ID)
    expect(version).toBe(5)
    expect(body.title).toBeUndefined()
    expect(body.posts[0]).toEqual({ id: 'p1', sealed: stored.posts[0].sealed, xlen: 12, images: [] })
    expect(body.posts[1].sealed).not.toEqual(stored.posts[1].sealed)
    expect(JSON.stringify(body)).not.toMatch(/second|secret/)
    expect(await openJson(key.privateKey, postInfo(ID, 'p2'), body.posts[1].sealed)).toEqual({ text: 'second, edited', embeddedTweet: null })
    await act(async () => {})
    expect(idbSet).not.toHaveBeenCalled()
  })

  it('after an edit, localStorage and sessionStorage hold none of the plain text', async () => {
    localStorage.setItem('unrelated', 'x')
    setUnlocked(key)
    renderEditor()
    fireEvent.change(await screen.findByLabelText('Post 2 text'), { target: { value: 'second, edited marker' } })
    await waitFor(() => expect(draftsApi.update).toHaveBeenCalledTimes(1), { timeout: 3000 })
    await act(async () => {})
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const name = store.key(i)
        expect(`${name}=${store.getItem(name)}`).not.toMatch(/secret|second|marker|Secret title/)
      }
    }
    expect(localStorage.getItem('unrelated')).toBe('x') // the scan reads real entries
    localStorage.clear()
  })

  it('seals to the unlocked key, even when the server sends another public key', async () => {
    const other = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const { x, y } = await crypto.subtle.exportKey('jwk', other.publicKey)
    keysApi.get.mockResolvedValue({ public_key: { kty: 'EC', crv: 'P-256', x, y } })
    setUnlocked(key)
    renderEditor()
    fireEvent.change(await screen.findByLabelText('Post 2 text'), { target: { value: 'sealed to mine' } })
    await waitFor(() => expect(draftsApi.update).toHaveBeenCalledTimes(1), { timeout: 3000 })
    const body = draftsApi.update.mock.calls[0][1]
    expect(await openJson(key.privateKey, postInfo(ID, 'p2'), body.posts[1].sealed)).toEqual({ text: 'sealed to mine', embeddedTweet: null })
    await expect(openJson(other.privateKey, postInfo(ID, 'p2'), body.posts[1].sealed)).rejects.toThrow()
  })

  it('seals with the draft id the server sent, also when the address has it in capitals', async () => {
    setUnlocked(key)
    renderEditor(`/draft/${ID.toUpperCase()}`)
    fireEvent.change(await screen.findByLabelText('Post 2 text'), { target: { value: 'changed' } })
    await waitFor(() => expect(draftsApi.update).toHaveBeenCalledTimes(1), { timeout: 3000 })
    const body = draftsApi.update.mock.calls[0][1]
    expect(await openJson(key.privateKey, postInfo(ID, 'p2'), body.posts[1].sealed)).toEqual({ text: 'changed', embeddedTweet: null })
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

  it('a draft that does not open with the key shows an error, not ciphertext', async () => {
    const other = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
    setUnlocked({ privateKey: other.privateKey, publicJwk: key.publicJwk })
    renderEditor()
    await screen.findByText(/does not open with your key/)
    expect(screen.queryByLabelText('Draft title')).toBeNull()
  })
})
