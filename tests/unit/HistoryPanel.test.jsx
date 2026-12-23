import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import HistoryPanel, { agoText, changeRows } from '../../src/components/HistoryPanel.jsx'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'
import { draftsApi } from '../../src/utils/api.js'
import { openLockedDraft } from '../../src/utils/lockedDrafts.js'
import { postInfo, sealJson } from '../../src/utils/sealedBox.js'

vi.mock('../../src/utils/api.js', () => ({
  draftsApi: { revisions: vi.fn(), revision: vi.fn(), restoreRevision: vi.fn(), get: vi.fn() }
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const renderPanel = (props = {}) =>
  render(
    <MemoryRouter>
      <ConfirmProvider>
        <div id="root" />
        <HistoryPanel open onClose={() => {}} draftId="d1" onRestore={vi.fn()} {...props} />
      </ConfirmProvider>
    </MemoryRouter>
  )

describe('HistoryPanel', () => {
  it('says there is no history yet', async () => {
    draftsApi.revisions.mockResolvedValue({ revisions: [], next_before: null })
    renderPanel()
    expect(await screen.findByText('No history yet')).toBeTruthy()
    expect(screen.queryByText('Load more')).toBeNull()
  })

  it('shows a failed list as an alert and tries again', async () => {
    draftsApi.revisions.mockRejectedValueOnce(new Error('Server down')).mockResolvedValueOnce({ revisions: [], next_before: null })
    renderPanel()
    expect((await screen.findByRole('alert')).textContent).toContain('Server down')
    await userEvent.click(screen.getByText('Try again'))
    expect(await screen.findByText('No history yet')).toBeTruthy()
  })

  it('lists a row as who, when and what, and loads more', async () => {
    const row = (seq) => ({ seq, actor_name: 'ChatGPT', actor_kind: 'app', created_at: new Date(Date.now() - 180000).toISOString(), label: null, summary: 'changed post 2, added post 5' })
    draftsApi.revisions.mockResolvedValueOnce({ revisions: [row(3)], next_before: 3 }).mockResolvedValueOnce({ revisions: [row(2)], next_before: null })
    renderPanel()
    expect(await screen.findByText('ChatGPT · 3 min ago · changed post 2, added post 5')).toBeTruthy()
    await userEvent.click(screen.getByText('Load more'))
    await waitFor(() => expect(screen.getAllByText(/ChatGPT/).length).toBe(2))
    expect(screen.queryByText('Load more')).toBeNull()
  })
})

describe('compare requests', () => {
  it('ignores an older answer that arrives after a newer one', async () => {
    const row = { seq: 2, actor_name: 'Editor', actor_kind: 'user', created_at: new Date().toISOString(), label: null, summary: 'changed post 1' }
    draftsApi.revisions.mockResolvedValue({ revisions: [row], next_before: null })
    const answer = (text) => ({ revision: row, state: { posts: [{ text }] }, diff: { title: null, added: [], removed: [], moved: [], rewritten: [], edited: [] } })
    let older
    draftsApi.revision.mockImplementationOnce(() => new Promise((resolve) => (older = resolve))).mockResolvedValueOnce(answer('newest'))
    renderPanel()
    await userEvent.click(await screen.findByText('Open'))
    await userEvent.click(screen.getByLabelText('Preview'))
    expect(await screen.findByText('newest')).toBeTruthy()
    older(answer('stale'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText('stale')).toBeNull()
    expect(screen.getByText('newest')).toBeTruthy()
  })
})

const rev2 = { seq: 2, actor_name: 'Editor', actor_kind: 'user', created_at: new Date().toISOString(), label: null, summary: 'changed post 1' }
const emptyDiff = { title: null, added: [], removed: [], moved: [], rewritten: [], edited: [] }

describe('a Hebrew restore error (#734)', () => {
  it('shows inside a dir="auto" element, so it lays out right-to-left', async () => {
    const he = 'הנעילה או ביטול הנעילה של הטיוטה עדיין בתהליך. חכו שזה יסתיים ונסו שוב.'
    draftsApi.get.mockResolvedValue({ title: '', posts: [] })
    draftsApi.revision.mockResolvedValue({ revision: rev2, against: 'current', state: { posts: [] }, diff: emptyDiff })
    const onRestore = vi.fn().mockRejectedValueOnce(new Error(he))
    draftsApi.revisions.mockResolvedValue({ revisions: [rev2], next_before: null })
    renderPanel({ onRestore })
    await userEvent.click(await screen.findByText('Open'))
    await userEvent.click(await screen.findByText('Restore this version'))
    await userEvent.click(screen.getAllByText('Restore this version').at(-1))
    const alert = await screen.findByRole('alert')
    const text = screen.getByText(he)
    expect(alert.contains(text)).toBe(true)
    expect(text.closest('[dir="auto"]')).toBe(text)
  })
})

describe('compare texts and labels', () => {
  const openCompare = async () => {
    draftsApi.revisions.mockResolvedValue({ revisions: [rev2], next_before: null })
    renderPanel()
    await userEvent.click(await screen.findByText('Open'))
  }

  it('against the draft now: a total rewrite shows Now and In revision 2, and the legend says what the marks mean', async () => {
    draftsApi.get.mockResolvedValue({ title: '', posts: [{ id: 'a', text: 'Totally different words here' }] })
    draftsApi.revision.mockResolvedValue({
      revision: rev2,
      against: 'current',
      state: { posts: [{ id: 'b', text: 'Original post text' }] },
      diff: { ...emptyDiff, rewritten: [{ fromId: 'a', fromN: 0, toId: 'b', toN: 0, index: 0, words: null, post: { id: 'b', text: 'Original post text' } }] }
    })
    await openCompare()
    expect(await screen.findByText('Now')).toBeTruthy()
    expect(screen.getByText('Totally different words here')).toBeTruthy()
    expect(screen.getByText('In revision 2')).toBeTruthy()
    expect(screen.getByText('Original post text')).toBeTruthy()
    expect(screen.getByText('Struck through: in the draft now. Underlined: in revision 2.')).toBeTruthy()
  })

  it('against the revision before: a total rewrite shows Before from that revision and After', async () => {
    draftsApi.get.mockResolvedValue({ title: '', posts: [] })
    draftsApi.revision.mockImplementation((id, seq, against) =>
      Promise.resolve(
        seq === 1
          ? { revision: { seq: 1 }, against: null, state: { posts: [{ id: 'a', text: 'First version text' }] }, diff: emptyDiff }
          : {
              revision: rev2,
              against: against === 'current' ? 'current' : 1,
              state: { posts: [{ id: 'b', text: 'Second version text' }] },
              diff: { ...emptyDiff, rewritten: [{ fromId: 'a', fromN: 0, toId: 'b', toN: 0, index: 0, words: null, post: { id: 'b', text: 'Second version text' } }] }
            }
      )
    )
    await openCompare()
    await userEvent.click(screen.getByLabelText('Compare with the revision before'))
    expect(await screen.findByText('First version text')).toBeTruthy()
    expect(screen.getByText('Before')).toBeTruthy()
    expect(screen.getByText('After')).toBeTruthy()
    expect(screen.getByText('Second version text')).toBeTruthy()
    expect(screen.getByText('Struck through: in the revision before. Underlined: in this revision.')).toBeTruthy()
  })

  it('shows the text of a removed post', async () => {
    draftsApi.get.mockResolvedValue({ title: '', posts: [{ id: 'a', text: 'Kept' }, { id: 'z', text: 'This post is gone' }] })
    draftsApi.revision.mockResolvedValue({ revision: rev2, against: 'current', state: { posts: [{ id: 'a', text: 'Kept' }] }, diff: { ...emptyDiff, removed: [{ id: 'z', n: 0, index: 1 }] } })
    await openCompare()
    expect(await screen.findByText('Post 2 removed')).toBeTruthy()
    expect(screen.getByText('This post is gone')).toBeTruthy()
  })

  it('reads again when the draft changed during the compare, so text and diff match', async () => {
    const stale = { title: '', version: 1, posts: [{ id: 'z', text: 'Old text' }] }
    const fresh = { title: '', version: 2, posts: [{ id: 'z', text: 'Newer text' }] }
    // First round: version 1 before, 2 after (another app saved). Second round: stable at 2.
    draftsApi.get.mockResolvedValueOnce(stale).mockResolvedValueOnce(fresh).mockResolvedValue(fresh)
    draftsApi.revision.mockResolvedValue({ revision: rev2, against: 'current', state: { posts: [] }, diff: { ...emptyDiff, removed: [{ id: 'z', n: 0, index: 0 }] } })
    await openCompare()
    expect(await screen.findByText('Newer text')).toBeTruthy()
    expect(screen.queryByText('Old text')).toBeNull()
    expect(draftsApi.revision).toHaveBeenCalledTimes(2)
  })

  it('"Try again" after a failed restore sends the restore again, not the compare', async () => {
    draftsApi.get.mockResolvedValue({ title: '', posts: [] })
    draftsApi.revision.mockResolvedValue({ revision: rev2, against: 'current', state: { posts: [] }, diff: emptyDiff })
    const onRestore = vi.fn().mockRejectedValueOnce(new Error('Restore failed')).mockResolvedValueOnce('restored')
    draftsApi.revisions.mockResolvedValue({ revisions: [rev2], next_before: null })
    renderPanel({ onRestore })
    await userEvent.click(await screen.findByText('Open'))
    await userEvent.click(await screen.findByText('Restore this version'))
    await userEvent.click(screen.getAllByText('Restore this version').at(-1))
    expect((await screen.findByRole('alert')).textContent).toContain('Restore failed')
    const reads = draftsApi.revision.mock.calls.length
    await userEvent.click(screen.getByText('Try again'))
    await waitFor(() => expect(onRestore).toHaveBeenCalledTimes(2))
    expect(draftsApi.revision.mock.calls.length).toBe(reads)
  })

  it('#911: on a published draft (readOnly) the restore button is disabled', async () => {
    draftsApi.get.mockResolvedValue({ title: '', posts: [] })
    draftsApi.revision.mockResolvedValue({ revision: rev2, against: 'current', state: { posts: [] }, diff: emptyDiff })
    draftsApi.revisions.mockResolvedValue({ revisions: [rev2], next_before: null })
    const onRestore = vi.fn()
    renderPanel({ onRestore, readOnly: true })
    await userEvent.click(await screen.findByText('Open'))
    const button = await screen.findByRole('button', { name: 'Restore this version' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(button)
    expect(onRestore).not.toHaveBeenCalled()
  })
})

describe('a locked draft (#398)', () => {
  it('opens both sealed states in the browser and shows the word diff; no ciphertext shows', async () => {
    const D = 'aaaaaaaa-2222-4333-8444-bbbbbbbbbbbb'
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
    const pub = { kty: 'EC', crv: 'P-256', x, y }
    const post = async (text) => ({ id: 'p1', sealed: await sealJson(pub, postInfo(D, 'p1'), { text, embeddedTweet: null }), xlen: text.length, images: [] })
    const now = { id: D, locked: true, version: 4, title: null, posts: [await post('hello old world')] }
    const before = { title: null, posts: [await post('hello new world')] }
    draftsApi.revisions.mockResolvedValue({ revisions: [rev2], next_before: null })
    draftsApi.get.mockResolvedValue(now)
    draftsApi.revision.mockResolvedValue({ revision: rev2, against: null, state: before, diff: null })
    const openState = async (state) => (await openLockedDraft({ ...state, id: D }, pair.privateKey)).draft
    renderPanel({ openState })
    await userEvent.click(await screen.findByText('Open'))
    expect((await screen.findByText('old')).tagName).toBe('DEL')
    expect(screen.getByText('new').tagName).toBe('INS')
    expect(screen.getByText('Post 1 changed')).toBeTruthy()
    expect(document.body.textContent).not.toContain(before.posts[0].sealed.c.slice(0, 12))
  })
})

describe('Load more across a restore', () => {
  it('drops an older page that arrives after a restore reloaded the list', async () => {
    const row = (seq) => ({ seq, actor_name: 'Editor', actor_kind: 'user', created_at: new Date().toISOString(), label: null, summary: `change ${seq}` })
    let olderPage
    draftsApi.revisions
      .mockResolvedValueOnce({ revisions: [row(3)], next_before: 3 })
      .mockImplementationOnce(() => new Promise((resolve) => (olderPage = resolve)))
      .mockResolvedValue({ revisions: [row(4), row(3)], next_before: null })
    draftsApi.revision.mockResolvedValue({ revision: row(3), against: 'current', state: { posts: [] }, diff: emptyDiff })
    draftsApi.get.mockResolvedValue({ title: '', posts: [] })
    renderPanel({ onRestore: vi.fn().mockResolvedValue('restored') })
    await screen.findByText(/change 3/)
    await userEvent.click(screen.getByText('Load more'))
    // Load more is still waiting: open the revision and restore it, which reloads the list.
    await userEvent.click(screen.getByLabelText('Open revision 3'))
    await userEvent.click(await screen.findByText('Restore this version'))
    await userEvent.click(screen.getAllByText('Restore this version').at(-1))
    expect(await screen.findByText(/change 4/)).toBeTruthy()
    await act(async () => olderPage({ revisions: [row(2)], next_before: null }))
    expect(screen.queryByText(/change 2/)).toBeNull()
    expect(screen.getByText(/change 4/)).toBeTruthy()
  })
})

describe('restore in flight', () => {
  it('cannot be closed until the restore answers', async () => {
    const row = { seq: 2, actor_name: 'Editor', actor_kind: 'user', created_at: new Date().toISOString(), label: null, summary: 'changed post 1' }
    draftsApi.revisions.mockResolvedValue({ revisions: [row], next_before: null })
    draftsApi.revision.mockResolvedValue({ revision: row, state: { posts: [] }, diff: { title: null, added: [], removed: [], moved: [], rewritten: [], edited: [] } })
    let finish
    const onRestore = vi.fn(() => new Promise((resolve) => (finish = resolve)))
    renderPanel({ onRestore })
    await userEvent.click(await screen.findByText('Open'))
    await userEvent.click(await screen.findByText('Restore this version'))
    await userEvent.click(screen.getAllByText('Restore this version').at(-1))
    await waitFor(() => expect(onRestore).toHaveBeenCalled())
    expect(screen.getByText('Close').closest('button').getAttribute('aria-disabled') ?? String(screen.getByText('Close').closest('button').disabled)).toBe('true')
    expect(screen.getByText('All revisions').closest('button').disabled).toBe(true)
    finish('restored')
    await waitFor(() => expect(screen.getByText('Close').closest('button').getAttribute('aria-disabled')).not.toBe('true'))
  })
})

describe('helpers', () => {
  it('writes the age in plain words', () => {
    const now = Date.parse('2026-12-02T12:00:00Z')
    expect(agoText('2026-12-02T11:59:30Z', now)).toBe('just now')
    expect(agoText('2026-12-02T11:57:00Z', now)).toBe('3 min ago')
    expect(agoText('2026-12-02T09:00:00Z', now)).toBe('3 h ago')
  })

  it('puts the moved badge on an edited post and orders rows by place', () => {
    const diff = {
      title: null,
      added: [{ id: 'c', n: 0, index: 2, post: { text: 'new' } }],
      removed: [],
      edited: [{ id: 'a', n: 0, index: 0, words: [{ op: 'same', text: 'x' }], post: { text: 'x' } }],
      moved: [{ id: 'a', n: 0, from: 5, to: 0 }],
      rewritten: []
    }
    const rows = changeRows(diff, { posts: [] })
    expect(rows.map((r) => r.kind)).toEqual(['edited', 'added'])
    expect(rows[0].moved).toBe(6)
  })
})
