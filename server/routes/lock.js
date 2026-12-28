// Lock or unlock an existing draft, history included (#400; plan 3.5, 3.7; docs/architecture/private-drafts.md). Browser
// session only: the browser reads every row, seals or opens each value and file, and sends the set in one call. One
// transaction: version, exactly the stored keys, every row written, and last a check that no row keeps the other format
// (409, nothing changed). Old files go after the commit, so a rolled-back swap never loses one. Errors name no value.
import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { requireSessionUser, requireUser } from '../session.js'
import { redactForViewAs } from '../view-as-redact.js'
import { canonicalId, openDraft, readValues, sealDraft, sealerFor } from '../data-keys.js'
import { isBrowser, lockedPosts, lockedTitle, readTitle, shownDraft } from '../locked-drafts.js'
import { blobKey, imageUrlsFrom, isOwnedBlobUrl } from '../draft-images.js'
import { deleteBlobUrls, listBlobPrefix } from '../blob.js'
import { logError } from '../log-error.js'
import { PUBLISHED_ERROR } from './draft-edits.js'
import { encryptionModeSql, flagJoin } from '../admin/flag-sql.js'
import { COLUMNS, etagHeaders, ifMatchOf, isUuid, notFound, staleResponse, tagOf, usedImageUrls, storedPosts, validTitle } from './drafts.js'

const MAX_BODY = 4_000_000 // Vercel's request body limit is 4.5 MB
const INCOMPLETE = 'Done. Some old image copies of this draft may remain; lock or unlock again to clear them.'
const MISMATCH = 'The upload does not match this draft and its history. Nothing was changed.'
const NOT_CLEARED = 'A readable copy of this draft could not be cleared, so it was not locked. Nothing was changed.'

// The locked format in SQL (server/locked-drafts.js): a post { id, sealed, xlen, images }, a title '' or lockedTitle's JSON.
const LOCKED_POST = (p) => `(jsonb_typeof(${p}) = 'object' and jsonb_typeof(${p}->'sealed') = 'object'
  and (${p} - 'id' - 'sealed' - 'xlen' - 'images') = '{}'::jsonb and ((${p}->'sealed') - 'v' - 'epk' - 'n' - 'c') = '{}'::jsonb
  and jsonb_typeof(${p}->'sealed'->'c') = 'string')`
const SEALED_TITLE = (t) => `${t} ~ '^\\{"v":1,"epk":"[A-Za-z0-9_-]+","n":"[A-Za-z0-9_-]+","c":"[A-Za-z0-9_-]+"\\}$'`
const POSTS = (column) => `jsonb_array_elements(case when jsonb_typeof(${column}) = 'array' then ${column} else '[]'::jsonb end)`

// Rows in the wrong format after a swap: after a lock any value not locked (also server-key values), after an unlock any sealed one.
const LEFT_OVER = {
  true: `select (select count(*) from drafts d where d.id = $1 and (not d.locked or not (d.title = '' or ${SEALED_TITLE('d.title')})
                   or exists (select 1 from ${POSTS('d.posts')} e(p) where not ${LOCKED_POST('e.p')})))
              + (select count(*) from draft_revisions where draft_id = $1 and title <> '' and not ${SEALED_TITLE('title')})
              + (select count(*) from draft_post_versions where draft_id = $1 and body is not null and not ${LOCKED_POST('body')}) as wrong`,
  false: `select (select count(*) from drafts d where d.id = $1 and (d.locked or ${SEALED_TITLE('d.title')}
                    or exists (select 1 from ${POSTS('d.posts')} e(p) where jsonb_typeof(e.p) = 'object' and e.p ? 'sealed')))
               + (select count(*) from draft_revisions where draft_id = $1 and ${SEALED_TITLE('title')})
               + (select count(*) from draft_post_versions where draft_id = $1 and jsonb_typeof(body) = 'object' and body ? 'sealed') as wrong`
}

/**
 * The plain copies kept by the encryption job (#391, `plain_backup`) go with a lock only for an account whose `encryption`
 * flag is `yes` (shadow and no keep them: the owner's decision on #391). The job itself is the only other place that deletes one.
 */
const backupsGoWithTheLock = async (q, uid) =>
  (await q(`select ${encryptionModeSql()} = 'yes' as yes from users u ${flagJoin('encryption')} where u.id = $1`, [uid])).rows[0]?.yes === true

async function clearHistoryBackups(q, draftId) {
  await q('update draft_revisions set plain_backup = null where draft_id = $1 and plain_backup is not null', [draftId])
  await q('update draft_post_versions set plain_backup = null where draft_id = $1 and plain_backup is not null', [draftId])
}

/**
 * A lock deletes the draft's marks, the kept notes of its cleared marks (#1148) and the answers to its writing rules (#1053): each quotes
 * text the server can read, and a locked draft must hold none (docs/plans/draft-marks.md I4). The draft row lock taken at the start is the one a write of either takes, so it
 * is inserted before this delete or sees `locked` and answers 409. An unlock does nothing.
 */
const dropNotes = (q, draftId, lock) =>
  lock ? q('with marks as (delete from draft_marks where draft_id = $1), kept as (delete from mark_history where draft_id = $1) delete from draft_rule_verdicts where draft_id = $1', [draftId]) : undefined

async function requireBackupsGone(q, draftId) {
  const { rows } = await q(
    `select (select count(*) from drafts where id = $1 and plain_backup is not null)
          + (select count(*) from draft_revisions where draft_id = $1 and plain_backup is not null)
          + (select count(*) from draft_post_versions where draft_id = $1 and plain_backup is not null) as wrong`,
    [draftId]
  )
  if (Number(rows[0].wrong) !== 0) throw new HttpError(409, NOT_CLEARED)
}

const READ_ROWS = `select coalesce((select jsonb_agg(jsonb_build_object('seq', seq, 'title', title) order by seq)
                              from draft_revisions where draft_id = $1 and title is not null), '[]'::jsonb) as titles,
                          coalesce((select jsonb_agg(jsonb_build_object('key', post_id, 'seq', seq, 'body', body) order by seq, post_id)
                              from draft_post_versions where draft_id = $1), '[]'::jsonb) as versions`

/** GET /api/drafts/:id/rows: the draft, the revision titles and every post row as stored (server-key values opened). */
async function draftRows({ request, params }) {
  const session = await requireUser(request)
  redactForViewAs(session, 'open')
  if (!isBrowser(session)) throw new HttpError(403, 'This action needs a signed-in browser session')
  if (!isUuid(params.id)) throw notFound()
  const { rows } = await query(`select ${COLUMNS}, (select to_jsonb(h) from (${READ_ROWS}) h) as history from drafts where id = $1 and user_id = $2`,
    [params.id, session.uid])
  if (!rows[0]) throw notFound()
  const { history, ...stored } = rows[0]
  const id = canonicalId(params.id)
  if (stored.locked) {
    return json({
      draft: shownDraft(session, stored),
      titles: history.titles.map((row) => ({ seq: row.seq, title: readTitle(row.title) })),
      versions: history.versions
    }, 200, etagHeaders(stored.version))
  }
  const where = (postId, field) => ({ userId: session.uid, draftId: id, postId, field })
  const bodies = history.versions.filter((row) => row.body !== null && typeof row.body === 'object' && !Array.isArray(row.body))
  const plain = await readValues(session, [
    ...history.titles.map((row) => [row.title, where('', 'title')]),
    ...bodies.flatMap((row) => ['text', 'embeddedTweet'].map((field) => [row.body[field], where(typeof row.body.id === 'string' ? row.body.id : '', field)]))
  ])
  history.titles.forEach((row, i) => { row.title = plain[i] })
  bodies.forEach((row, i) => {
    const [text, embeddedTweet] = plain.slice(history.titles.length + 2 * i)
    row.body = { ...row.body, ...(row.body.text !== undefined ? { text } : {}), ...(row.body.embeddedTweet !== undefined ? { embeddedTweet } : {}) }
  })
  return json({ draft: await openDraft(session, stored), ...history }, 200, etagHeaders(stored.version))
}

/** The checked rows of an upload, in the format of the swap: a sealed value for a lock, a plain one for an unlock. */
function checkedUpload(body, lock) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.titles) || !Array.isArray(body.versions)) {
    throw new HttpError(400, 'Send title, posts, titles and versions.')
  }
  const title = lock ? lockedTitle(body.title ?? null) : validTitle(body.title)
  const post = (one) => (lock ? lockedPosts([one])[0] : storedPosts([one])[0])
  const posts = lock ? lockedPosts(body.posts).map((one) => ({ images: [], ...one })) : storedPosts(body.posts)
  const seqOf = (seq) => {
    if (!Number.isInteger(seq) || seq < 0) throw new HttpError(400, 'seq must be a whole number')
    return seq
  }
  const titles = body.titles.map((row) => ({ seq: seqOf(row?.seq), title: lock ? lockedTitle(row.title ?? null) : validTitle(row.title) }))
  const versions = body.versions.map((row) => {
    if (typeof row?.key !== 'string' || row.key.length > 200) throw new HttpError(400, 'key must be a history key')
    return { key: row.key, seq: seqOf(row.seq), body: row.body === null ? null : post(row.body) }
  })
  return { title, posts, titles, versions }
}

/**
 * H13b: an unlock stores the plain text the browser opened, so it is sealed with the server key first: the draft, every
 * revision title and every post row. Each value is bound to this draft and its post id, as a read opens it.
 */
async function sealUnlocked(session, draftId, upload, keys) {
  if (!keys) return
  const now = await sealDraft(keys, session.uid, draftId, { title: upload.title, posts: upload.posts })
  upload.title = now.title
  upload.posts = now.posts
  for (const row of upload.titles) row.title = (await sealDraft(keys, session.uid, draftId, { title: row.title })).title
  for (const row of upload.versions) if (row.body !== null) row.body = (await sealDraft(keys, session.uid, draftId, { posts: [row.body] })).posts[0]
}

/** Image addresses fit the new format: after a lock only sealed files of this draft, after an unlock no sealed file. */
function checkImages(uid, draftId, upload, lock) {
  const urls = imageUrlsFrom([...upload.posts, ...upload.versions.map((row) => row.body).filter(Boolean)])
  const sealedFile = (url) => isOwnedBlobUrl(url, uid) && blobKey(url).startsWith(`drafts/${uid}/${draftId}/`) && blobKey(url).endsWith('.sealed')
  if (lock ? !urls.every(sealedFile) : urls.some((url) => blobKey(url)?.endsWith('.sealed'))) throw new HttpError(409, MISMATCH)
}

const keyOf = (key, seq) => `${key}|${seq}`

/** The uploaded keys are exactly the stored ones: titles by seq, post rows by (key, seq), each removed where it was, same post id. */
function sameKeys(stored, draft, upload) {
  const posts = Array.isArray(draft.posts) ? draft.posts : []
  if (posts.length !== upload.posts.length || posts.some((post, i) => post?.id !== upload.posts[i].id)) return false
  const seqs = new Set(stored.titles.map((row) => row.seq))
  const sent = new Set(upload.titles.map((row) => row.seq))
  if (sent.size !== upload.titles.length || sent.size !== seqs.size || [...sent].some((seq) => !seqs.has(seq))) return false
  const kept = new Map(stored.versions.map((row) => [keyOf(row.key, row.seq), row.body]))
  if (kept.size !== upload.versions.length) return false
  return upload.versions.every((row) => {
    const key = keyOf(row.key, row.seq)
    if (!kept.has(key)) return false
    const was = kept.get(key)
    kept.delete(key) // a key sent twice is a mismatch
    return was === null ? row.body === null : row.body !== null && was?.id === row.body.id
  })
}

/** POST /api/drafts/:id/lock and /unlock: one swap, see the top of this file. If-Match is required. */
function swap(lock) {
  return async ({ request, params }) => {
    const session = await requireSessionUser(request)
    if (!isUuid(params.id)) throw notFound()
    const expected = ifMatchOf(request)
    const sent = await readJson(request, MAX_BODY)
    // The folder as it was before the swap: a file another tab uploads after the commit is not this swap's to remove.
    const { files: present, complete } = await folderFiles(session.uid, canonicalId(params.id))
    // H13b: the sealing gate and the user key are read before the transaction. The pool has one connection: a gate
    // worked out by another request on the pool could not finish while this transaction held it.
    const sealer = lock ? null : await sealerFor(session)

    const { response, doomed } = await transaction(async (q) => {
      const { rows } = await q(`select ${COLUMNS}, (select to_jsonb(h) from (${READ_ROWS}) h) as history,
                                       exists (select 1 from user_keys where user_id = $2) as has_key
                                  from drafts where id = $1 and user_id = $2 for update`, [params.id, session.uid])
      if (!rows[0]) throw notFound() // before any other answer: another user's draft is a 404 whatever was sent
      const { history, has_key: hasKey, ...stored } = rows[0]
      if (stored.is_published) throw new HttpError(409, PUBLISHED_ERROR) // a published draft is read-only: no swap, no write
      if (expected === null || expected.any) throw new HttpError(428, 'Send If-Match with the version you read.')
      const upload = checkedUpload(sent, lock)
      checkImages(session.uid, canonicalId(params.id), upload, lock)
      if (stored.locked === lock) throw new HttpError(409, lock ? 'This draft is already locked.' : 'This draft is not locked.')
      if (lock && !hasKey) throw new HttpError(409, 'Turn on private drafts first.')
      if (stored.version !== tagOf(expected)) return { response: staleResponse(session, await openDraft(session, stored, q)), doomed: null }
      if (!sameKeys(history, stored, upload)) throw new HttpError(409, MISMATCH)

      const clearBackup = lock && (await backupsGoWithTheLock(q, session.uid))
      if (!lock) await sealUnlocked(session, canonicalId(params.id), upload, sealer)
      // The history trigger writes nothing in this mode: a swap is no edit, and no plain revision 0 (plan 3.7).
      await q("set local app.revision_mode = 'rewrite'")
      const { rows: written } = await q(
        `update drafts set title = $3, posts = $4::jsonb, locked = $5, version = version + 1, updated_at = now(),
                plain_backup = case when $6 then null else plain_backup end
          where id = $1 and user_id = $2 returning ${COLUMNS}`,
        [params.id, session.uid, upload.title, JSON.stringify(upload.posts), lock, clearBackup]
      )
      await dropNotes(q, params.id, lock)
      await q(`update draft_revisions r set title = u.title from jsonb_to_recordset($2::jsonb) as u(seq int, title text)
                where r.draft_id = $1 and r.seq = u.seq`, [params.id, JSON.stringify(upload.titles)])
      await q(`update draft_post_versions v set body = u.body from jsonb_to_recordset($2::jsonb) as u(key text, seq int, body jsonb)
                where v.draft_id = $1 and v.post_id = u.key and v.seq = u.seq and u.body is not null`,
      [params.id, JSON.stringify(upload.versions.filter((row) => row.body !== null))])
      if (clearBackup) await clearHistoryBackups(q, params.id)
      // Last: no row of this draft may still hold a value of the other format, or the whole swap is undone.
      const { rows: left } = await q(LEFT_OVER[lock], [params.id])
      if (Number(left[0].wrong) !== 0) throw new HttpError(409, lock ? NOT_CLEARED : MISMATCH)
      if (clearBackup) await requireBackupsGone(q, params.id)

      const before = imageUrlsFrom([...(Array.isArray(stored.posts) ? stored.posts : []), ...history.versions.map((row) => row.body).filter(Boolean)])
      const after = new Set(imageUrlsFrom([...upload.posts, ...upload.versions.map((row) => row.body).filter(Boolean)]))
      return {
        response: json({ draft: shownDraft(session, lock ? written[0] : await openDraft(session, written[0], q)), ...(complete ? {} : { cleanup_incomplete: true, notice: INCOMPLETE }) }, 200, etagHeaders(written[0].version)),
        doomed: [...new Set(before)].filter((url) => !after.has(url) && isOwnedBlobUrl(url, session.uid))
      }
    })
    if (doomed) await sweepFiles(session.uid, doomed, present, lock)
    return response
  }
}

/**
 * The draft folder's files: the ledger (image_files) first, then one listing of the user's folder (at most 1000 files) as a
 * second check. Only files whose key is in this user's folder for this draft count. complete is false when the listing
 * failed or was cut off, or the ledger could not be read: some copies may then remain.
 */
async function folderFiles(uid, draftId) {
  const inFolder = (url) => blobKey(url)?.startsWith(`drafts/${uid}/${draftId}/`)
  const urls = new Set()
  let complete = true
  try {
    const { rows } = await query('select url from image_files where user_id = $1 and strpos(url, $2) > 0', [uid, `/drafts/${uid}/${draftId}/`])
    for (const row of rows) if (inFolder(row.url)) urls.add(row.url)
  } catch (err) {
    complete = false
    logError('[lock] reading the image ledger failed', err)
  }
  try {
    const listing = await listBlobPrefix(`drafts/${uid}/`)
    for (const file of listing.files) if (inFolder(file.url)) urls.add(file.url)
    if (listing.truncated) complete = false
  } catch (err) {
    complete = false
    logError('[lock] listing the draft files failed', err)
  }
  return { files: [...urls], complete }
}

/** After the commit: old row files and pre-swap folder files of the old format, when unused. Never undoes the swap. */
async function sweepFiles(uid, doomed, present, lock) {
  try {
    const found = present.filter((url) => !(lock && blobKey(url).endsWith('.sealed')))
    const candidates = [...new Set([...doomed, ...found])]
    if (candidates.length === 0) return
    const used = await usedImageUrls(query, uid, candidates, null)
    await deleteBlobUrls(candidates.filter((url) => !used.has(url)))
  } catch (err) {
    logError('[lock] removing the old files failed', err)
  }
}

export const lockRoutes = [
  { method: 'GET', path: '/drafts/:id/rows', handler: draftRows },
  { method: 'POST', path: '/drafts/:id/lock', handler: swap(true) },
  { method: 'POST', path: '/drafts/:id/unlock', handler: swap(false) }
]
