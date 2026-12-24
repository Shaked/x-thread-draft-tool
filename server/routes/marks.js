// Draft marks (docs/plans/draft-marks.md section 5): words the owner marked for an AI app to fix, with a kind and a note. Owner only.
// A mark write never touches the drafts row (no version, no revision, no If-Match). POST and PATCH take the draft's row lock, as
// server/routes/lock.js does, so a mark cannot land on a draft that a lock request has just emptied (I4). The quote and the note are
// draft text: sealed with the user's key on write when sealing is on, opened on read, and bound to the mark's own id.
import { createHash } from 'node:crypto'
import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { requireUser } from '../session.js'
import { redactForViewAs } from '../view-as-redact.js'
import { canonicalId, openDraft, readValues, sealerFor } from '../data-keys.js'
import { seal } from '../data-crypto.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { MARK_KINDS, markKindOf } from '../../src/utils/markKinds.js'
import { anchorMark, marksOf } from '../../src/utils/markAnchor.js'
import { PUBLISHED_ERROR, POST_NOT_FOUND } from './draft-edits.js'
import { isUuid, notFound, notSealedLooking } from './drafts.js'

const MAX_MARKS = 100
const MAX_QUOTE = 1000
const MAX_NOTE = 1000
const MAX_POST_ID = 200
const MAX_OFFSET = 2_000_000_000 // start_at and end_at are integer columns
const MARKS_OFF = 'Marks are not turned on for this account.'
const LOCKED = 'This draft is locked. Marks work only on drafts that are not locked.'
const MARK_GONE = 'This mark was already cleared.'
const NOTE_NEEDED = 'A note mark needs a note.'
const STALE_TEXT = 'The post text changed. Save, then mark again.'
const TOO_MANY = `This draft has ${MAX_MARKS} marks. Clear some first.`

const MARK_COLUMNS = 'id, post_id, kind, start_at, end_at, quote, note, created_at, updated_at'

// The draft row with the `marks` flag of its owner. The flag is a scalar subquery: Postgres refuses `for update` with an outer join at
// the same level, and `for update of d` does not lock the users or feature_flags row (server/admin/flags.js locks that row when a flag
// changes). d.id and d.title are selected because openDraft opens sealed title and post values by draft id.
const FLAG = `(select ${flagValueSql('off')} from users u ${flagJoin('marks')} where u.id = d.user_id) as marks_flag`
const LOCK_DRAFT = `select d.id, d.title, d.posts, d.locked, d.is_published, ${FLAG} from drafts d where d.id = $1 and d.user_id = $2 for update of d`
/** Two columns for a statement on `drafts d`: the `marks` flag of the owner and every mark, for openMarks. */
export const MARKS_COLUMNS = `${FLAG},
  coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'post_id', m.post_id, 'kind', m.kind, 'start', m.start_at, 'end', m.end_at,
    'quote', m.quote, 'note', m.note, 'created_at', m.created_at, 'updated_at', m.updated_at) order by m.id)
    from draft_marks m where m.draft_id = d.id), '[]'::jsonb) as marks`
// GET: the draft, the flag and every mark in one statement.
const READ_MARKS = `select d.id, d.title, d.posts, d.locked, d.is_published, d.version, ${MARKS_COLUMNS}
  from drafts d where d.id = $1 and d.user_id = $2`
// Resolve: the owner check, the delete and the count of what is left, in one statement. The count sees the rows from before the delete.
const RESOLVE_MARKS = `with owned as (select id from drafts where id = $1 and user_id = $2),
  removed as (delete from draft_marks m using owned where m.draft_id = owned.id and m.id in (select jsonb_array_elements_text($3::jsonb)::uuid) returning m.id)
  select (select count(*)::int from owned) as found,
         coalesce((select jsonb_agg(id) from removed), '[]'::jsonb) as cleared,
         (select count(*)::int from draft_marks m where m.draft_id = $1 and m.user_id = $2) - (select count(*)::int from removed) as open`

const bad = (message) => new HttpError(400, message)
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const where = (session, draftId, markId, field) => ({ userId: session.uid, draftId: canonicalId(draftId), postId: markId, field })
const isoOf = (time) => new Date(time).toISOString()

function checkedBody(body) {
  if (!isObject(body)) throw bad('Body must be a JSON object')
  return body
}

function checkedKind(kind) {
  if (typeof kind !== 'string' || !markKindOf(kind)) throw bad(`kind must be one of ${MARK_KINDS.map((one) => one.id).join(', ')}`)
  return kind
}

function checkedNote(note) {
  if (typeof note !== 'string' || note.length > MAX_NOTE) throw bad(`note must be a string of at most ${MAX_NOTE} characters`)
  return notSealedLooking(note)
}

/** { start, end, quote } of a body: whole-number offsets, a range of at most 1000, and a quote of 1 to 1000 characters. */
function checkedRange(body) {
  const { start, end, quote } = body
  if (!Number.isInteger(start) || start < 0 || start > MAX_OFFSET) throw bad('start must be a whole number from 0')
  if (!Number.isInteger(end) || end <= start || end - start > MAX_QUOTE) throw bad(`end must be a whole number after start, at most ${MAX_QUOTE} characters later`)
  if (typeof quote !== 'string' || quote.length < 1 || quote.length > MAX_QUOTE) throw bad(`quote must be a string of 1 to ${MAX_QUOTE} characters`)
  return { start, end, quote: notSealedLooking(quote) }
}

const needsNote = (kind, note) => kind === 'note' && note.trim() === ''

function checkedCreate(body) {
  checkedBody(body)
  const { post_id: postId } = body
  if (typeof postId !== 'string' || postId.length < 1 || postId.length > MAX_POST_ID) throw bad(`post_id must be a string of 1 to ${MAX_POST_ID} characters`)
  const range = checkedRange(body)
  const kind = checkedKind(body.kind)
  const note = body.note === undefined ? '' : checkedNote(body.note)
  if (needsNote(kind, note)) throw bad(NOTE_NEEDED)
  return { postId, ...range, kind, note }
}

/** What a PATCH changes: { kind?, note?, range? }. The range is start, end and quote together. */
function checkedChange(body) {
  checkedBody(body)
  const change = {}
  if (body.kind !== undefined) change.kind = checkedKind(body.kind)
  if (body.note !== undefined) change.note = checkedNote(body.note)
  const rangeKeys = ['start', 'end', 'quote'].filter((key) => body[key] !== undefined)
  if (rangeKeys.length > 0 && rangeKeys.length < 3) throw bad('Send start, end and quote together.')
  if (rangeKeys.length === 3) change.range = checkedRange(body)
  if (Object.keys(change).length === 0) throw bad('Send kind, note, or start, end and quote.')
  return change
}

/**
 * The draft row with its lock held, and the answers every mark write shares, in this order: 404 (another user's draft too), 403 when
 * the flag is off, 409 locked, 409 published. Runs inside the transaction; `q` is its query function.
 */
async function lockedDraft(q, params, session) {
  const { rows } = await q(LOCK_DRAFT, [params.id, session.uid])
  const stored = rows[0]
  if (!stored) throw notFound()
  refuseUnlessOn(stored)
  if (stored.locked) throw new HttpError(409, LOCKED, 'locked')
  if (stored.is_published) throw new HttpError(409, PUBLISHED_ERROR)
  return stored
}

function refuseUnlessOn(stored) {
  if (stored.marks_flag !== 'on') throw new HttpError(403, MARKS_OFF, 'marks_off')
}

/** The mark as the API shows it: plain quote and note, anchored offsets, status and post_index. */
const shown = (mark) => ({
  id: mark.id,
  post_id: mark.post_id,
  post_index: mark.post_index,
  kind: mark.kind,
  quote: mark.quote,
  note: mark.note,
  start: mark.start,
  end: mark.end,
  status: mark.status,
  created_at: isoOf(mark.created_at),
  updated_at: isoOf(mark.updated_at)
})

/** Opens the quote and the note of stored marks ({ id, quote, note, ... }); `run` is the transaction's query function inside one. */
export async function openMarks(session, draftId, marks, run = query) {
  const plain = await readValues(session, marks.flatMap((mark) => [[mark.quote, where(session, draftId, mark.id, 'markQuote')], [mark.note, where(session, draftId, mark.id, 'markNote')]]), run)
  return marks.map((mark, i) => ({ ...mark, quote: plain[2 * i], note: plain[2 * i + 1] }))
}

/** The value as it is stored: sealed with the user's key when sealing is on, bound to this mark's id. An empty note stays ''. */
const sealedValue = (sealer, session, draftId, markId, field, value) => (sealer && value !== '' ? seal(sealer, where(session, draftId, markId, field), value) : value)

/** A mark row of the table as marksOf wants it: start and end, not the column names. */
const rowMark = (row) => ({ id: row.id, post_id: row.post_id, kind: row.kind, start: row.start_at, end: row.end_at, quote: row.quote, note: row.note, created_at: row.created_at, updated_at: row.updated_at })

const textOf = (post) => (typeof post?.text === 'string' ? post.text : '')

/** The post of the draft, or a 404. */
function postOf(draft, postId) {
  const post = (Array.isArray(draft.posts) ? draft.posts : []).find((one) => one !== null && typeof one === 'object' && one.id === postId)
  if (!post) throw new HttpError(404, POST_NOT_FOUND)
  return post
}

/** The range as it will be stored: the quote found at (or nearest to) the offsets sent, or a 409 when the post no longer holds it. */
function anchoredRange(post, range) {
  const anchored = anchorMark(textOf(post), range)
  if (anchored.status === 'stale') throw new HttpError(409, STALE_TEXT, 'stale_text')
  return { start: anchored.start, end: anchored.end, quote: range.quote }
}

/** The tag of the marks of a draft at one version: changes with the version and with any mark written or cleared. */
function tagOf(version, marks) {
  const digest = createHash('md5')
    .update([...marks].sort((a, b) => (a.id < b.id ? -1 : 1)).map((mark) => `${mark.id}:${mark.updated_at}`).join('\n'))
    .digest('hex')
  return `"${version}.${digest.slice(0, 16)}"`
}

const matchesTag = (request, tag) => (request.headers.get('if-none-match') ?? '').split(',').some((one) => one.trim().replace(/^W\//, '') === tag)

/** The kinds that are present in the marks, with what each asks for in both languages, so an agent reading only this route knows. */
function kindsOf(marks) {
  const kinds = {}
  for (const { kind } of marks) {
    const one = markKindOf(kind)
    if (one) kinds[kind] = { label: one.label, label_he: one.labelHe, en: one.en, he: one.he }
  }
  return kinds
}

/** The caller, for a route that shows or takes the text of their own draft: view-as is 403, an id that is no uuid 404. */
export async function ownerSession(request, params) {
  const session = await requireUser(request)
  redactForViewAs(session, 'open')
  if (!isUuid(params.id)) throw notFound()
  return session
}

/** GET /api/drafts/:id/marks */
async function listMarks({ request, params }) {
  const session = await ownerSession(request, params)
  const { rows } = await query(READ_MARKS, [params.id, session.uid])
  const stored = rows[0]
  if (!stored) throw notFound()
  refuseUnlessOn(stored)
  if (stored.locked) throw new HttpError(409, LOCKED, 'locked')
  const tag = tagOf(stored.version, stored.marks)
  if (matchesTag(request, tag)) return new Response(null, { status: 304, headers: { etag: tag, 'cache-control': 'no-store' } })
  const draft = await openDraft(session, stored)
  const marks = marksOf(draft.posts, await openMarks(session, params.id, stored.marks))
  return json({ draft_id: stored.id, version: stored.version, marks: marks.map(shown), kinds: kindsOf(marks) }, 200, { etag: tag })
}

/** POST /api/drafts/:id/marks */
async function createMark({ request, params }) {
  const session = await ownerSession(request, params)
  const mark = checkedCreate(await readJson(request))
  // The sealing gate and the user key are read before the transaction: the pool has one connection, and a cold instance's gate runs its
  // own queries, which could not finish while the transaction held it (as in server/routes/lock.js).
  const sealer = await sealerFor(session)
  const id = crypto.randomUUID()
  return json({ mark: await transaction(async (q) => {
    const stored = await lockedDraft(q, params, session)
    // A separate statement, after the lock is held: under Read Committed a subquery of the locking statement keeps the snapshot from
    // before its lock wait, so two requests at 99 marks could both see 99.
    const { rows: counted } = await q('select count(*)::int as mark_count from draft_marks where draft_id = $1', [params.id])
    if (Number(counted[0].mark_count) >= MAX_MARKS) throw new HttpError(409, TOO_MANY, 'too_many')
    const draft = await openDraft(session, stored, q)
    const range = anchoredRange(postOf(draft, mark.postId), mark)
    const { rows } = await q(
      `insert into draft_marks (id, draft_id, user_id, post_id, kind, start_at, end_at, quote, note) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning ${MARK_COLUMNS}`,
      [id, params.id, session.uid, mark.postId, mark.kind, range.start, range.end, await sealedValue(sealer, session, params.id, id, 'markQuote', range.quote), await sealedValue(sealer, session, params.id, id, 'markNote', mark.note)]
    )
    const [made] = marksOf(draft.posts, [{ ...rowMark(rows[0]), quote: range.quote, note: mark.note }])
    return shown(made)
  }) }, 201)
}

/** PATCH /api/drafts/:id/marks/:markId */
async function updateMark({ request, params }) {
  const session = await ownerSession(request, params)
  const change = checkedChange(await readJson(request))
  const sealer = await sealerFor(session)
  return json({ mark: await transaction(async (q) => {
    const stored = await lockedDraft(q, params, session)
    // The mark row is locked too: resolve deletes marks without the draft lock, so without it a resolve between this read and the update
    // would leave the update with no row.
    // The limit of 100 is for new marks: it is not checked here, or a draft at 100 could not edit a mark.
    const found = isUuid(params.markId) ? (await q(`select ${MARK_COLUMNS} from draft_marks where id = $1 and draft_id = $2 for update`, [params.markId, params.id])).rows[0] : undefined
    if (!found) throw new HttpError(404, MARK_GONE)
    const draft = await openDraft(session, stored, q)
    const [current] = await openMarks(session, params.id, [rowMark(found)], q)
    const range = change.range ? anchoredRange(postOf(draft, found.post_id), change.range) : null
    const next = { ...current, kind: change.kind ?? current.kind, note: change.note ?? current.note, ...(range ?? {}) }
    if (needsNote(next.kind, next.note)) throw bad(NOTE_NEEDED)
    // Only the columns that change are written, so a value that is not changing (a plain mark from before sealing) is never sent again.
    const sealField = (field, value) => sealedValue(sealer, session, params.id, found.id, field, value)
    const sets = { kind: next.kind, ...(range ? { start_at: range.start, end_at: range.end, quote: await sealField('markQuote', range.quote) } : {}), ...(change.note !== undefined ? { note: await sealField('markNote', change.note) } : {}) }
    const names = Object.keys(sets)
    const { rows } = await q(
      `update draft_marks set ${names.map((name, i) => `${name} = $${i + 3}`).join(', ')}, updated_at = now() where id = $1 and draft_id = $2 returning ${MARK_COLUMNS}`,
      [found.id, params.id, ...names.map((name) => sets[name])]
    )
    if (!rows[0]) throw new HttpError(404, MARK_GONE)
    const [updated] = marksOf(draft.posts, [{ ...rowMark(rows[0]), quote: next.quote, note: next.note }])
    return shown(updated)
  }) })
}

/** POST /api/drafts/:id/marks/resolve: clears marks by id. Idempotent, and open with the flag off, on a locked draft and on a published one. */
async function resolveMarks({ request, params }) {
  const session = await ownerSession(request, params)
  const body = checkedBody(await readJson(request))
  const valid = Array.isArray(body.ids) && body.ids.length >= 1 && body.ids.length <= MAX_MARKS && body.ids.every(isUuid)
  if (!valid) throw bad(`ids must be a list of 1 to ${MAX_MARKS} mark ids`)
  const ids = [...new Set(body.ids.map((id) => id.toLowerCase()))]
  const { rows } = await query(RESOLVE_MARKS, [params.id, session.uid, JSON.stringify(ids)])
  if (rows[0].found !== 1) throw notFound()
  const cleared = new Set(rows[0].cleared)
  return json({ cleared: ids.filter((id) => cleared.has(id)), not_found: ids.filter((id) => !cleared.has(id)), open: Number(rows[0].open) })
}

export const markRoutes = [
  { method: 'GET', path: '/drafts/:id/marks', handler: listMarks, ci: true },
  { method: 'POST', path: '/drafts/:id/marks', handler: createMark, ci: true },
  { method: 'POST', path: '/drafts/:id/marks/resolve', handler: resolveMarks, ci: true },
  { method: 'PATCH', path: '/drafts/:id/marks/:markId', handler: updateMark, ci: true }
]
