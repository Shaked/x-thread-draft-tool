// @vitest-environment node
// #400 (E273 task H19): lock or unlock an existing draft, history included. The test plays the browser with the browser's own
// code (src/utils/lockDraft.js); fetch goes to the router with the owner's cookie. Image files live in a fake Blob store.
// Each test names the step it guards: removing a step of the swap (a table, the last check, the file delete) fails one.
// Part 1 of 3 (lock, unlock and the refusals of a bad upload). #746 split one file into three so each stays well under the time budget; the setup is in helpers/lock-draft.js.
import { describe, expect, it, vi } from 'vitest'

// The editor's offline copy (IndexedDB): the helper forgets it after a lock.
vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
// An image from a link (an AI app's add_image_from_url): fetched by a fake.
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { del as idbDel } from 'idb-keyval'
import { openBytes, postImageInfo } from '../../src/utils/sealedBox.js'
import { fileIdOf } from '../../src/utils/lockedImages.js'
import { swapDraft } from '../../src/utils/lockDraft.js'
import { PRIV, MARK, MARK_HE, store, deleted, db, carol, key, call, ageRevisions, allTables, draftState, plainDraftWithHistory, history, openedHistory, plainOf, lockUpload, useLockDraftSetup } from './helpers/lock-draft.js'

useLockDraftSetup()

describe('lock an existing draft (#400)', () => {
  it('seals every title, post version and image file; the marker is in no table and no stored file; the plain file is deleted', async () => {
    const { id, url } = await plainDraftWithHistory()
    const before = await history(id)
    expect(before.length).toBe(3)
    expect(await allTables()).toContain(MARK) // a control
    const plainBytes = store.get(url.slice(PRIV.length)).body
    expect(Buffer.from(plainBytes).toString('latin1')).toContain(MARK) // a control: the stored file holds the marker

    const draft = await swapDraft(id, true, key)
    expect(draft.locked).toBe(true)
    const tables = await allTables()
    for (const marker of [MARK, MARK_HE]) expect(tables).not.toContain(marker)
    for (const [path, file] of store) expect(Buffer.from(file.body).toString('latin1'), path).not.toContain(MARK)
    expect(deleted).toEqual([url])
    expect(store.has(url.slice(PRIV.length))).toBe(false)
    expect(idbDel.mock.calls.map(([k]) => k).sort()).toEqual([`draft-${id}`, `draft-${id}-mine`]) // the offline plain copy

    // The same history, opened with the key; no revision was added by the lock.
    expect(plainOf(await openedHistory(id))).toEqual(plainOf(before))
    // The new file opens for its post and holds the picture.
    const sealedUrl = draft.posts.find((post) => post.id === 'a').images[0].url
    const bytes = store.get(sealedUrl.slice(PRIV.length)).body
    expect(Buffer.from(await openBytes(key.privateKey, postImageInfo(id, 'a', fileIdOf(sealedUrl)), bytes))).toEqual(Buffer.from(plainBytes))
  })

  const BACKUP_COUNTS = `select (select count(*)::int from drafts where plain_backup is not null) as drafts,
              (select count(*)::int from draft_revisions where plain_backup is not null) as revisions,
              (select count(*)::int from draft_post_versions where plain_backup is not null) as versions`
  async function draftWithBackups(flag) {
    const { id } = await plainDraftWithHistory()
    const copy = JSON.stringify({ title: `${MARK} backup`, posts: [{ id: 'a', text: `${MARK_HE} backup` }] })
    await db.pg.query('update drafts set plain_backup = $2::jsonb where id = $1', [id, copy])
    await db.pg.query('update draft_revisions set plain_backup = $2::jsonb where draft_id = $1', [id, copy])
    await db.pg.query('update draft_post_versions set plain_backup = $2::jsonb where draft_id = $1', [id, copy])
    if (flag) await db.pg.query(`update users set ui_flags = jsonb_build_object('encryption', $2::text) where id = $1`, [carol.id, flag])
    expect(await allTables()).toContain(MARK_HE) // a control
    return id
  }

  it('locking clears the plain backup copies of the encryption job (#391) only for an account set to yes', async () => {
    const id = await draftWithBackups('yes')
    await swapDraft(id, true, key)
    expect((await db.pg.query(BACKUP_COUNTS)).rows[0]).toEqual({ drafts: 0, revisions: 0, versions: 0 })
    expect(await allTables()).not.toContain(MARK_HE)
    await db.pg.query(`update users set ui_flags = '{}'::jsonb where id = $1`, [carol.id])
  })

  it.each([[undefined], ['shadow'], ['no']])('locking keeps the plain backup copies when the encryption flag is %s', async (flag) => {
    const id = await draftWithBackups(flag)
    await swapDraft(id, true, key)
    const kept = (await db.pg.query(BACKUP_COUNTS)).rows[0]
    expect(kept.drafts).toBe(1)
    expect(kept.revisions).toBeGreaterThan(0)
    expect(kept.versions).toBeGreaterThan(0)
    await db.pg.query(`update users set ui_flags = '{}'::jsonb where id = $1`, [carol.id])
  })

  it('unlock gives back the exact texts and history, and plain image files; the sealed files are deleted', async () => {
    const { id } = await plainDraftWithHistory()
    const before = await history(id)
    const lockedDraft = await swapDraft(id, true, key)
    const sealedUrl = lockedDraft.posts.find((post) => post.id === 'a').images[0].url
    deleted.length = 0

    const draft = await swapDraft(id, false, key)
    expect(draft.locked).toBe(false)
    expect(draft.title).toBe(`${MARK_HE} new title`)
    expect(plainOf(await history(id))).toEqual(plainOf(before))
    expect(deleted).toEqual([sealedUrl])
    const plainUrl = draft.posts.find((post) => post.id === 'a').images[0].url
    expect(plainUrl.endsWith('.sealed')).toBe(false)
    expect(Buffer.from(store.get(plainUrl.slice(PRIV.length)).body).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const { rows } = await db.pg.query("select count(*)::int as n from draft_post_versions where draft_id = $1 and body ? 'sealed'", [id])
    expect(rows[0].n).toBe(0)
  })

  it('can unlock and restore an older revision after a legacy link was cleared', async () => {
    const link = 'https://x.com/author/status/123?s=20'
    const post = { id: 'a', text: 'old', images: [], embeddedTweet: link }
    const { id } = await db.insertDraft(carol.id, { title: 'Archive', posts: [post] })
    await ageRevisions(id)
    const cleared = await call(`/drafts/${id}`, { method: 'PATCH', body: { posts: [{ ...post, text: 'new', embeddedTweet: null }] } })
    expect(cleared.status).toBe(200)
    const before = await history(id)
    const old = before.find(item => item.posts[0].embeddedTweet === link)
    expect(old).toBeDefined()
    await swapDraft(id, true, key)
    const unlocked = await swapDraft(id, false, key)
    expect(unlocked.posts[0].embeddedTweet).toBeNull()
    expect(plainOf(await history(id))).toEqual(plainOf(before))
    const restored = await call(`/drafts/${id}/revisions/${old.seq}/restore`, { method: 'POST', body: {} })
    expect(restored.status).toBe(200)
    expect((await restored.json()).draft.posts[0]).toMatchObject(post)
    await swapDraft(id, true, key)
    expect((await swapDraft(id, false, key)).posts[0].embeddedTweet).toBe(link)
  })

  it('a draft with no history: locking it leaves no revision row (the trigger writes nothing in rewrite mode)', async () => {
    const id = crypto.randomUUID()
    await db.pg.exec(`begin; set local app.revision_mode = 'rewrite';
      insert into drafts (id, user_id, title, posts) values ('${id}', '${carol.id}', '${MARK} bare', '[{"id":"a","text":"${MARK} bare post","images":[]}]'); commit;`)
    expect((await draftState(id)).revisions).toEqual([])
    await swapDraft(id, true, key)
    const after = await draftState(id)
    expect(after.revisions).toEqual([])
    expect(after.versions).toEqual([])
    expect(await allTables()).not.toContain(MARK)
  })

  it('lock and unlock of a published draft are 409 and write nothing (#911)', async () => {
    const { id } = await plainDraftWithHistory()
    const { body } = await lockUpload(id)
    await db.pg.query('update drafts set is_published = true, published_at = now() where id = $1', [id])
    const was = await draftState(id)
    const lock = await call(`/drafts/${id}/lock`, { method: 'POST', body, headers: { 'if-match': `"${was.draft.version}"` } })
    expect(lock.status).toBe(409)
    expect((await lock.json()).error).toBe('This draft is published. Duplicate it to edit.')
    expect(await draftState(id)).toEqual(was)

    await db.pg.query('update drafts set is_published = false, published_at = null where id = $1', [id])
    await swapDraft(id, true, key)
    await db.pg.query('update drafts set is_published = true, published_at = now() where id = $1', [id])
    const locked = await draftState(id)
    const unlock = await call(`/drafts/${id}/unlock`, { method: 'POST', body: {}, headers: { 'if-match': `"${locked.draft.version}"` } })
    expect(unlock.status).toBe(409)
    expect((await unlock.json()).error).toBe('This draft is published. Duplicate it to edit.')
    expect(await draftState(id)).toEqual(locked)
  })

  it('locking deletes the marks of the draft and their kept notes (their quote and note are text the server could read); a lock that is refused keeps them; unlocking makes none (docs/plans/draft-marks.md I4)', async () => {
    const { id } = await plainDraftWithHistory()
    const other = (await (await call('/drafts', { method: 'POST', body: { title: 'Other', posts: [{ id: 'a', text: 'Other text' }] } })).json()).draft.id
    const addMark = (draftId, quote, note) =>
      db.pg.query("insert into draft_marks (draft_id, user_id, post_id, kind, start_at, end_at, quote, note) values ($1, $2, 'a', 'note', 0, 5, $3, $4)", [draftId, carol.id, quote, note])
    const marksOf = async (draftId) => (await db.pg.query('select quote, note from draft_marks where draft_id = $1', [draftId])).rows
    await addMark(id, `${MARK} quote`, `${MARK_HE} note`)
    await addMark(other, 'kept', 'kept too')
    // The kept note of a cleared mark (#1148, mark_history) goes with the lock too.
    const keep = (draftId, note) => db.pg.query("insert into mark_history (id, user_id, draft_id, kind, note, created_at) values (gen_random_uuid(), $1, $2, 'note', $3, now())", [carol.id, draftId, note])
    await keep(id, `${MARK} kept note`)
    await keep(other, 'kept history')
    expect(await allTables()).toContain(MARK_HE) // a control: the marks hold the marker

    // A refused lock (a stale version) rolls the whole swap back, the marks with it.
    const { body } = await lockUpload(id)
    const was = await draftState(id)
    expect((await call(`/drafts/${id}/lock`, { method: 'POST', body, headers: { 'if-match': `"${was.draft.version - 1}"` } })).status).toBe(412)
    expect(await marksOf(id)).toHaveLength(1)

    await swapDraft(id, true, key)
    expect(await marksOf(id)).toEqual([])
    expect(await allTables()).not.toContain(MARK_HE)
    expect(await marksOf(other)).toEqual([{ quote: 'kept', note: 'kept too' }]) // another draft is not touched
    expect((await db.pg.query('select draft_id, note from mark_history')).rows).toEqual([{ draft_id: other, note: 'kept history' }])

    await swapDraft(id, false, key)
    expect(await marksOf(id)).toEqual([])
  })

  it('a stale version is 412 and nothing changes', async () => {
    const { id } = await plainDraftWithHistory()
    const { body } = await lockUpload(id)
    const was = await draftState(id)
    const res = await call(`/drafts/${id}/lock`, { method: 'POST', body, headers: { 'if-match': `"${was.draft.version - 1}"` } })
    expect(res.status).toBe(412)
    expect(await draftState(id)).toEqual(was)
    expect((await call(`/drafts/${id}/lock`, { method: 'POST', body })).status).toBe(428) // If-Match is required
  })

  it('a missing, extra or repeated revision row is 409 and nothing changes (files included)', async () => {
    const { id } = await plainDraftWithHistory()
    const { rows, body } = await lockUpload(id)
    const was = await draftState(id)
    const files = [...store.keys()]
    const tag = { 'if-match': `"${rows.draft.version}"` }
    const variants = [
      { ...body, versions: body.versions.slice(1) },
      { ...body, versions: [...body.versions, { ...body.versions[0], seq: 99 }] },
      { ...body, versions: [...body.versions.slice(1), body.versions[1]] },
      { ...body, titles: body.titles.slice(1) },
      { ...body, titles: [body.titles[0], body.titles[0]] },
      { ...body, posts: [...body.posts].reverse() }
    ]
    for (const [i, sent] of variants.entries()) {
      const res = await call(`/drafts/${id}/lock`, { method: 'POST', body: sent, headers: tag })
      expect(res.status, `variant ${i}`).toBe(409)
    }
    expect(await draftState(id)).toEqual(was)
    expect(deleted).toEqual([])
    expect([...store.keys()]).toEqual(files)
  })

  it('a copy that cannot be cleared refuses the lock (409) and nothing changes (the last check)', async () => {
    const { id } = await plainDraftWithHistory()
    const { rows, body } = await lockUpload(id)
    const was = await draftState(id)
    // A revision title that a write cannot replace stands for any copy the swap cannot clear.
    await db.pg.exec(`create or replace function keep_title() returns trigger language plpgsql as $$ begin new.title := old.title; return new; end $$;
      create trigger keep_title before update on draft_revisions for each row execute function keep_title();`)
    try {
      const res = await call(`/drafts/${id}/lock`, { method: 'POST', body, headers: { 'if-match': `"${rows.draft.version}"` } })
      expect(res.status).toBe(409)
      expect((await res.json()).error).toContain('could not be cleared')
    } finally {
      await db.pg.exec('drop trigger keep_title on draft_revisions; drop function keep_title();')
    }
    expect(await draftState(id)).toEqual(was)
    expect(deleted).toEqual([])
  })
})
