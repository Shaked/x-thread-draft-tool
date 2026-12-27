// Draft marks (docs/plans/draft-marks.md section 5): words the owner marked for an AI app to fix, with a kind and a note. Owner only.
// A mark write never touches the drafts row (no version, no revision, no If-Match). POST and PATCH take the draft's row lock, as
// server/routes/lock.js does, so a mark cannot land on a draft that a lock request has just emptied (I4). The quote and the note are
// draft text: sealed with the user's key on write when sealing is on, opened on read, and bound to the mark's own id.
// A mark can also be on an image, the embedded post or the whole post (docs/plans/mark-media.md, #1147): `target`, no range, and the quote
// holds the image's or the embedded post's address ('' for a whole post). Such a mark stores the range 0..1 (the columns are required), and
// every read shows null for it.
import { createHash } from 'node:crypto'
import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { requireUser } from '../session.js'
import { redactForViewAs } from '../view-as-redact.js'
import { canonicalId, openDraft, readValues, sealerFor } from '../data-keys.js'
import { seal } from '../data-crypto.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { DIAGRAM_DEFAULTS, DIAGRAM_DIRECTIONS, DIAGRAM_LANGUAGES, MARK_TARGETS, isCustomKind, kindsFor, markKindOf } from '../../src/utils/markKinds.js'
import { checkMarkerKind, markersOf } from './mark-kinds.js'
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
const NO_IMAGE = 'The post does not hold this image any more.'
const NO_EMBED = 'The post has no embedded post.'

const MARK_COLUMNS = 'id, post_id, target, kind, start_at, end_at, quote, note, options, created_at, updated_at'

// The draft row with the `marks` flag of its owner. The flag is a scalar subquery: Postgres refuses `for update` with an outer join at
// the same level, and `for update of d` does not lock the users or feature_flags row (server/admin/flags.js locks that row when a flag
// changes). d.id and d.title are selected because openDraft opens sealed title and post values by draft id.
const FLAG = `(select ${flagValueSql('off')} from users u ${flagJoin('marks')} where u.id = d.user_id) as marks_flag`
const LOCK_DRAFT = `select d.id, d.title, d.posts, d.locked, d.is_published, ${FLAG} from drafts d where d.id = $1 and d.user_id = $2 for update of d`
/** Two columns for a statement on `drafts d`: the `marks` flag of the owner and every mark, for openMarks. */
export const MARKS_COLUMNS = `${FLAG},
  coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'post_id', m.post_id, 'target', m.target, 'kind', m.kind,
    'start', case when m.target = 'text' then m.start_at end, 'end', case when m.target = 'text' then m.end_at end,
    'quote', m.quote, 'note', m.note, 'options', m.options, 'created_at', m.created_at, 'updated_at', m.updated_at) order by m.id)
    from draft_marks m where m.draft_id = d.id), '[]'::jsonb) as marks`
// GET: the draft, the flag and every mark in one statement.
// `markers_at`: when each marker the marks use last changed, so the ETag changes with a marker's label or ask (`kinds`).
const READ_MARKS = `select d.id, d.title, d.posts, d.locked, d.is_published, d.version, ${MARKS_COLUMNS},
  (select string_agg(k.id::text || ':' || k.updated_at::text, ',' order by k.id) from custom_mark_kinds k
    where k.user_id = d.user_id and 'custom:' || k.id::text in (select m.kind from draft_marks m where m.draft_id = d.id)) as markers_at
  from drafts d where d.id = $1 and d.user_id = $2`
// Resolve: the owner check, the delete and the count of what is left, in one statement. The count sees the rows from before the delete.
// With the owner's `mark_kinds` flag on, each cleared mark's kind, target and note (sealed as it was) go to mark_history, which "Suggest
// markers" reads (server/routes/mark-kinds.js): a mark that is cleared is gone from draft_marks. The draft row is held (`for key share`)
// before any mark is deleted, the order a lock takes them in (server/routes/lock.js), so the two cannot deadlock; a locked draft keeps no note.
const RESOLVE_MARKS = `with owned as (select d.id, d.locked, (select ${flagValueSql('off')} from users u ${flagJoin('mark_kinds')} where u.id = d.user_id) as kinds_flag
    from drafts d where d.id = $1 and d.user_id = $2 for key share of d),
  removed as (delete from draft_marks m using owned where m.draft_id = owned.id and m.id in (select jsonb_array_elements_text($3::jsonb)::uuid)
    returning m.id, m.user_id, m.draft_id, m.kind, m.target, m.note, m.created_at),
  kept as (insert into mark_history (id, user_id, draft_id, kind, target, note, created_at)
    select r.id, r.user_id, r.draft_id, r.kind, r.target, r.note, r.created_at from removed r, owned o where o.kinds_flag = 'on' and not o.locked
    on conflict (id) do nothing)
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

/** A fixed kind for `target`, or a marker id (`custom:<id>`), which the transaction checks against the account (checkMarkerKind). */
function checkedKind(kind, target) {
  if (isCustomKind(kind)) return kind.toLowerCase()
  const allowed = kindsFor(target).map((one) => one.id)
  if (typeof kind !== 'string' || !allowed.includes(kind)) throw bad(`kind must be one of ${allowed.join(', ')} (a mark on ${TARGET_WORDS[target]})`)
  return kind
}

const TARGET_WORDS = { text: 'words', image: 'an image', embed: 'the embedded post', post: 'a whole post' }

function checkedTarget(target) {
  if (target === undefined) return 'text'
  if (!MARK_TARGETS.includes(target)) throw bad(`target must be one of ${MARK_TARGETS.join(', ')}`)
  return target
}

/** The options a mark of `kind` stores: `{ language, direction }` for a diagram (the defaults for what is not sent), null for any other kind. */
function checkedOptions(options, kind) {
  if (kind !== 'diagram') {
    if (options !== undefined && options !== null) throw bad('options are only for a diagram mark.')
    return null
  }
  if (options !== undefined && options !== null && !isObject(options)) throw bad('options must be an object: { language, direction }.')
  const { language = DIAGRAM_DEFAULTS.language, direction = DIAGRAM_DEFAULTS.direction, ...rest } = options ?? {}
  if (Object.keys(rest).length > 0) throw bad('options take only language and direction.')
  if (!DIAGRAM_LANGUAGES.some((one) => one.id === language)) throw bad(`options.language must be one of ${DIAGRAM_LANGUAGES.map((one) => one.id).join(', ')}`)
  if (!DIAGRAM_DIRECTIONS.some((one) => one.id === direction)) throw bad(`options.direction must be one of ${DIAGRAM_DIRECTIONS.map((one) => one.id).join(', ')}`)
  return { language, direction }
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

/** What a mark that is not on words is put on: `{ image }` for an image (its address as the post holds it), nothing for the others. */
function checkedPlace(body, target) {
  if (['start', 'end', 'quote'].some((key) => body[key] !== undefined)) throw bad(`A mark on ${TARGET_WORDS[target]} has no start, end or quote.`)
  if (target !== 'image') {
    if (body.image !== undefined) throw bad('image is only for a mark on an image.')
    return {}
  }
  if (typeof body.image !== 'string' || body.image.length < 1 || body.image.length > MAX_QUOTE) throw bad(`image must be the image's address as the post holds it, 1 to ${MAX_QUOTE} characters`)
  return { image: notSealedLooking(body.image) }
}

function checkedCreate(body) {
  checkedBody(body)
  const { post_id: postId } = body
  if (typeof postId !== 'string' || postId.length < 1 || postId.length > MAX_POST_ID) throw bad(`post_id must be a string of 1 to ${MAX_POST_ID} characters`)
  const target = checkedTarget(body.target)
  const place = target === 'text' ? checkedRange(body) : checkedPlace(body, target)
  const kind = checkedKind(body.kind, target)
  const note = body.note === undefined ? '' : checkedNote(body.note)
  if (needsNote(kind, note)) throw bad(NOTE_NEEDED)
  return { postId, target, ...place, kind, note, options: checkedOptions(body.options, kind) }
}

/** What a PATCH changes: { kind?, note?, range?, options? }. The range is start, end and quote together. The kind and the options are
 * checked against the mark's target once the mark is read (checkedAgainst). */
function checkedChange(body) {
  checkedBody(body)
  const change = {}
  if (body.kind !== undefined) change.kind = body.kind
  if (body.note !== undefined) change.note = checkedNote(body.note)
  const rangeKeys = ['start', 'end', 'quote'].filter((key) => body[key] !== undefined)
  if (rangeKeys.length > 0 && rangeKeys.length < 3) throw bad('Send start, end and quote together.')
  if (rangeKeys.length === 3) change.range = checkedRange(body)
  if (body.options !== undefined) change.options = body.options
  if (Object.keys(change).length === 0) throw bad('Send kind, note, or start, end and quote. A diagram mark also takes options.')
  return change
}

/** The kind and the options a PATCH leaves on a stored mark of `target`: a kind that is not for the target, or a range on a mark that is not
 * on words, is a 400. A kind that changes away from diagram drops the options; one that changes to diagram takes the defaults. */
function checkedAgainst(change, target, current) {
  if (change.range && target !== 'text') throw bad(`A mark on ${TARGET_WORDS[target]} has no start, end or quote.`)
  const kind = change.kind === undefined ? current.kind : checkedKind(change.kind, target)
  const options = checkedOptions(change.options === undefined ? (kind === 'diagram' ? current.options : undefined) : change.options, kind)
  return { kind, options }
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

/** The mark as the API shows it: plain quote and note, anchored offsets, status and post_index; for a mark on an image, its image_index. */
const shown = (mark) => ({
  id: mark.id,
  post_id: mark.post_id,
  post_index: mark.post_index,
  target: mark.target ?? 'text',
  kind: mark.kind,
  quote: mark.quote,
  note: mark.note,
  start: mark.start ?? null,
  end: mark.end ?? null,
  ...(mark.target === 'image' ? { image_index: mark.image_index ?? null } : {}),
  options: mark.options ?? null,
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
const onWords = (row) => row.target === 'text'
const rowMark = (row) => ({ id: row.id, post_id: row.post_id, target: row.target, kind: row.kind, start: onWords(row) ? row.start_at : null, end: onWords(row) ? row.end_at : null, quote: row.quote, note: row.note, options: row.options, created_at: row.created_at, updated_at: row.updated_at })

// The stored range of a mark that is not on words: the columns are required (031_mark_targets.sql), and no read shows it.
const NO_RANGE = { start: 0, end: 1 }
const jsonOrNull = (value) => (value === null || value === undefined ? null : JSON.stringify(value))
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

/** What a new mark that is not on words stores in its quote: the image's address while the post holds it, the post's embedded post, or ''. */
function placeQuote(post, mark) {
  if (mark.target === 'post') return ''
  if (mark.target === 'embed') {
    if (typeof post.embeddedTweet !== 'string' || post.embeddedTweet === '') throw new HttpError(409, NO_EMBED, 'stale_media')
    return post.embeddedTweet
  }
  const images = Array.isArray(post.images) ? post.images.map((image) => (typeof image === 'string' ? image : image?.url)) : []
  if (!images.includes(mark.image)) throw new HttpError(409, NO_IMAGE, 'stale_media')
  return mark.image
}

/** The tag of the marks of a draft at one version: changes with the version, with any mark written or cleared, and with a marker they use. */
function tagOf(version, marks, markersAt) {
  const digest = createHash('md5')
    .update([...marks].sort((a, b) => (a.id < b.id ? -1 : 1)).map((mark) => `${mark.id}:${mark.updated_at}`).join('\n'))
    .update(markersAt ? `\n${markersAt}` : '')
    .digest('hex')
  return `"${version}.${digest.slice(0, 16)}"`
}

const matchesTag = (request, tag) => (request.headers.get('if-none-match') ?? '').split(',').some((one) => one.trim().replace(/^W\//, '') === tag)

/** The kinds that are present in the marks, with what each asks for in both languages, so an agent reading only this route knows. A marker
 * of the account has the user's own label and ask in both, and `custom: true`; markers are read only when a mark uses one. */
async function kindsOf(session, marks) {
  const markers = await markersOf(session, marks.map((mark) => mark.kind))
  const kinds = {}
  for (const { kind } of marks) {
    const one = markKindOf(kind)
    const marker = markers.get(kind)
    if (one) kinds[kind] = { label: one.label, label_he: one.labelHe, en: one.en, he: one.he }
    else if (marker) kinds[kind] = { label: marker.label, label_he: marker.label, en: marker.ask, he: marker.ask, custom: true }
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
  const tag = tagOf(stored.version, stored.marks, stored.markers_at)
  if (matchesTag(request, tag)) return new Response(null, { status: 304, headers: { etag: tag, 'cache-control': 'no-store' } })
  const draft = await openDraft(session, stored)
  const marks = marksOf(draft.posts, await openMarks(session, params.id, stored.marks))
  return json({ draft_id: stored.id, version: stored.version, marks: marks.map(shown), kinds: await kindsOf(session, marks) }, 200, { etag: tag })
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
    if (isCustomKind(mark.kind)) await checkMarkerKind(q, session, mark.kind, mark.target)
    // A separate statement, after the lock is held: under Read Committed a subquery of the locking statement keeps the snapshot from
    // before its lock wait, so two requests at 99 marks could both see 99.
    const { rows: counted } = await q('select count(*)::int as mark_count from draft_marks where draft_id = $1', [params.id])
    if (Number(counted[0].mark_count) >= MAX_MARKS) throw new HttpError(409, TOO_MANY, 'too_many')
    const draft = await openDraft(session, stored, q)
    const post = postOf(draft, mark.postId)
    const range = mark.target === 'text' ? anchoredRange(post, mark) : { ...NO_RANGE, quote: placeQuote(post, mark) }
    const { rows } = await q(
      `insert into draft_marks (id, draft_id, user_id, post_id, target, kind, start_at, end_at, quote, note, options) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
       returning ${MARK_COLUMNS}`,
      [id, params.id, session.uid, mark.postId, mark.target, mark.kind, range.start, range.end, await sealedValue(sealer, session, params.id, id, 'markQuote', range.quote), await sealedValue(sealer, session, params.id, id, 'markNote', mark.note), jsonOrNull(mark.options)]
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
    const { kind, options } = checkedAgainst(change, found.target, current)
    if (change.kind !== undefined && kind !== current.kind && isCustomKind(kind)) await checkMarkerKind(q, session, kind, found.target)
    const range = change.range ? anchoredRange(postOf(draft, found.post_id), change.range) : null
    const next = { ...current, kind, options, note: change.note ?? current.note, ...(range ?? {}) }
    if (needsNote(next.kind, next.note)) throw bad(NOTE_NEEDED)
    // Only the columns that change are written, so a value that is not changing (a plain mark from before sealing) is never sent again.
    const sealField = (field, value) => sealedValue(sealer, session, params.id, found.id, field, value)
    const sets = { kind, options: jsonOrNull(options), ...(range ? { start_at: range.start, end_at: range.end, quote: await sealField('markQuote', range.quote) } : {}), ...(change.note !== undefined ? { note: await sealField('markNote', change.note) } : {}) }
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
