import { createHash } from 'node:crypto'
import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { requireUser } from '../session.js'
import { redactForViewAs } from '../view-as-redact.js'
import { canonicalId, openDraft, readValues, sealerFor } from '../data-keys.js'
import { seal } from '../data-crypto.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { DIAGRAM_DEFAULTS, DIAGRAM_DIRECTIONS, DIAGRAM_LANGUAGES, MARK_TARGETS, isCustomKind, kindsFor, markKindOf } from '../../src/utils/markKinds.js'
import { keepPlaces } from '../mark-history.js'
import { checkMarkerKind, markersOf } from './mark-kinds.js'
import { wordsOf } from '../../src/utils/markWords.js'
import { withoutWord } from '../../src/utils/markStroke.js'
import { anchorMark, marksOf } from '../../src/utils/markAnchor.js'
import { PUBLISHED_ERROR, POST_NOT_FOUND } from './draft-edits.js'
import { isUuid, notFound, notSealedLooking } from './drafts.js'

export const MAX_MARKS = 100
const MAX_QUOTE = 1000
const CLOSED_AS = ['resolved', 'dismissed', 'cleanup']
const MAX_NOTE = 1000
const MAX_POST_ID = 200
const MAX_OFFSET = 2_000_000_000
const MARKS_OFF = 'Marks are not turned on for this account.'
const LOCKED = 'This draft is locked. Marks work only on drafts that are not locked.'
const MARK_GONE = 'This mark was already cleared.'
const NOTE_NEEDED = 'A note mark needs a note.'
const STALE_TEXT = 'The post text changed. Save, then mark again.'
const TOO_MANY = `This draft has ${MAX_MARKS} marks. Clear some first.`
const NO_IMAGE = 'The post does not hold this image any more.'
const NO_EMBED = 'The post has no embedded post.'

/** Which wording of a mark this is (#1170): eight characters that change with every edit of the mark. */
const revisionOf = (row) => `left(md5(${row}id::text || to_char(${row}updated_at at time zone 'UTC', 'YYYYMMDDHH24MISSUS')), 8)`
const MARK_REF = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:@([0-9a-f]{8}))?$/i

const MARK_COLUMNS = `id, post_id, target, kind, start_at, end_at, quote, note, options, created_at, updated_at, ${revisionOf('')} as revision`

export const FLAG = `(select ${flagValueSql('off')} from users u ${flagJoin('marks')} where u.id = d.user_id) as marks_flag`
const LOCK_DRAFT = `select d.id, d.title, d.posts, d.locked, d.is_published, ${FLAG} from drafts d where d.id = $1 and d.user_id = $2 for update of d`
export const MARKS_COLUMNS = `${FLAG},
  coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'post_id', m.post_id, 'target', m.target, 'kind', m.kind,
    'start', case when m.target = 'text' then m.start_at end, 'end', case when m.target = 'text' then m.end_at end,
    'quote', m.quote, 'note', m.note, 'options', m.options, 'created_at', m.created_at, 'updated_at', m.updated_at, 'revision', ${revisionOf('m.')}) order by m.id)
    from draft_marks m where m.draft_id = d.id), '[]'::jsonb) as marks`
export const READ_MARKS = `select d.id, d.title, d.posts, d.locked, d.is_published, d.version, ${MARKS_COLUMNS},
  (select string_agg(k.id::text || ':' || k.updated_at::text, ',' order by k.id) from custom_mark_kinds k
    where k.user_id = d.user_id and 'custom:' || k.id::text in (select m.kind from draft_marks m where m.draft_id = d.id)) as markers_at
  from drafts d where d.id = $1 and d.user_id = $2`
const RESOLVE_MARKS = `with owned as (select d.id, d.locked, (select ${flagValueSql('off')} from users u ${flagJoin('mark_kinds')} where u.id = d.user_id) as kinds_flag
    from drafts d where d.id = $1 and d.user_id = $2 for key share of d),
  wanted as (select (w->>'id')::uuid as id, w->>'revision' as revision from jsonb_array_elements($3::jsonb) w),
  removed as (delete from draft_marks m using owned, wanted w where m.draft_id = owned.id and m.id = w.id and (w.revision is null or w.revision = ${revisionOf('m.')})
    returning m.*, w.revision as seen),
  kept as (insert into mark_history (id, user_id, draft_id, kind, target, note, created_at, post_id, start_at, end_at, options, closed_as)
    select r.id, r.user_id, r.draft_id, r.kind, r.target, r.note, r.created_at, r.post_id,
           case when r.target = 'text' then r.start_at end, case when r.target = 'text' then r.end_at end, r.options, case when $4::text = 'resolved' and r.seen is null then null else $4::text end from removed r, owned o where o.kinds_flag = 'on' and not o.locked
    on conflict (id) do nothing returning id, target, closed_as)
  select (select count(*)::int from owned) as found,
         (select jsonb_agg(jsonb_build_object('id', r.id, 'quote', r.quote)) from kept k join removed r on r.id = k.id where k.target <> 'post' and k.closed_as is distinct from 'cleanup') as kept,
         coalesce((select jsonb_agg(id) from removed), '[]'::jsonb) as cleared,
         coalesce((select jsonb_agg(m.id) from draft_marks m join wanted w on w.id = m.id where m.draft_id = $1 and m.user_id = $2 and m.id not in (select id from removed)), '[]'::jsonb) as changed,
         (select count(*)::int from draft_marks m where m.draft_id = $1 and m.user_id = $2) - (select count(*)::int from removed) as open`

// A mark that RESOLVE_MARKS did not clear is changed only if it is still there: another call can clear it while that statement waits for its lock.
const STILL_OPEN = `select coalesce(jsonb_agg(id) filter (where id = any($3::uuid[])), '[]'::jsonb) as changed, count(*)::int as open
  from draft_marks where draft_id = $1 and user_id = $2`

const bad = (message) => new HttpError(400, message)
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const where = (session, draftId, markId, field) => ({ userId: session.uid, draftId: canonicalId(draftId), postId: markId, field })
const isoOf = (time) => new Date(time).toISOString()

function checkedBody(body) {
  if (!isObject(body)) throw bad('Body must be a JSON object')
  return body
}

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

function checkedRange(body) {
  const { start, end, quote } = body
  if (!Number.isInteger(start) || start < 0 || start > MAX_OFFSET) throw bad('start must be a whole number from 0')
  if (!Number.isInteger(end) || end <= start || end - start > MAX_QUOTE) throw bad(`end must be a whole number after start, at most ${MAX_QUOTE} characters later`)
  if (typeof quote !== 'string' || quote.length < 1 || quote.length > MAX_QUOTE) throw bad(`quote must be a string of 1 to ${MAX_QUOTE} characters`)
  return { start, end, quote: notSealedLooking(quote) }
}

const needsNote = (kind, note) => kind === 'note' && note.trim() === ''

function checkedPlace(body, target) {
  if (['start', 'end', 'quote'].some((key) => body[key] !== undefined)) throw bad(`A mark on ${TARGET_WORDS[target]} has no start, end or quote.`)
  if (body.embed !== undefined) {
    if (target !== 'embed') throw bad('embed is only for a mark on an embedded post.')
    if (typeof body.embed !== 'string' || !body.embed || body.embed.length > MAX_QUOTE) throw bad('embed must be the embedded post address.')
  }
  if (target !== 'image') {
    if (body.image !== undefined) throw bad('image is only for a mark on an image.')
    return { embed: body.embed }
  }
  if (typeof body.image !== 'string' || body.image.length < 1 || body.image.length > MAX_QUOTE) throw bad(`image must be the image's address as the post holds it, 1 to ${MAX_QUOTE} characters`)
  return { image: notSealedLooking(body.image) }
}

export function checkedCreate(body) {
  checkedBody(body)
  const { post_id: postId } = body
  if (typeof postId !== 'string' || postId.length < 1 || postId.length > MAX_POST_ID) throw bad(`post_id must be a string of 1 to ${MAX_POST_ID} characters`)
  const target = checkedTarget(body.target)
  if (body.request_id !== undefined && !isUuid(body.request_id)) throw bad('request_id must be a UUID.')
  if (body.request_id && target === 'embed' && !body.embed) throw bad('Send the embedded post address with request_id.')
  const place = target === 'text' ? checkedRange(body) : checkedPlace(body, target)
  const kind = checkedKind(body.kind, target)
  const note = body.note === undefined ? '' : checkedNote(body.note)
  if (needsNote(kind, note)) throw bad(NOTE_NEEDED)
  return { postId, target, ...place, kind, note, options: checkedOptions(body.options, kind), requestId: body.request_id?.toLowerCase() }
}

function checkedChange(body) {
  checkedBody(body)
  const change = {}
  if (body.kind !== undefined) change.kind = body.kind
  if (body.note !== undefined) change.note = checkedNote(body.note)
  const rangeKeys = ['start', 'end', 'quote'].filter((key) => body[key] !== undefined)
  if (rangeKeys.length > 0 && rangeKeys.length < 3) throw bad('Send start, end and quote together.')
  if (rangeKeys.length === 3) change.range = checkedRange(body)
  if (body.options !== undefined) change.options = body.options
  if (body.split_word !== undefined) change.splitWord = checkedBody(body.split_word)
  if (body.restore_ranges !== undefined) change.restore = checkedBody(body.restore_ranges)
  if (Object.keys(change).length === 0) throw bad('Send kind, note, or start, end and quote. A diagram mark also takes options.')
  return change
}

function checkedAgainst(change, target, current) {
  if (change.range && target !== 'text') throw bad(`A mark on ${TARGET_WORDS[target]} has no start, end or quote.`)
  const kind = change.kind === undefined ? current.kind : checkedKind(change.kind, target)
  const options = checkedOptions(change.options === undefined ? (kind === 'diagram' ? current.options : undefined) : change.options, kind)
  return { kind, options }
}

export async function lockedDraft(q, params, session) {
  const { rows } = await q(LOCK_DRAFT, [params.id, session.uid])
  const stored = rows[0]
  if (!stored) throw notFound()
  refuseUnlessOn(stored)
  refuseLocked(stored)
  if (stored.is_published) throw new HttpError(409, PUBLISHED_ERROR)
  return stored
}

export function refuseUnlessOn(stored) {
  if (stored.marks_flag !== 'on') throw new HttpError(403, MARKS_OFF, 'marks_off')
}

export function refuseLocked(stored) {
  if (stored.locked) throw new HttpError(409, LOCKED, 'locked')
}

const shown = (mark, marker) => ({
  id: mark.id,
  post_id: mark.post_id,
  post_index: mark.post_index,
  target: mark.target ?? 'text',
  kind: mark.kind,
  ...(marker ? { marker } : {}),
  quote: mark.quote,
  note: mark.note,
  start: mark.start ?? null,
  end: mark.end ?? null,
  ...(mark.target === 'image' ? { image_index: mark.image_index ?? null } : {}),
  options: mark.options ?? null,
  status: mark.status,
  created_at: isoOf(mark.created_at),
  updated_at: isoOf(mark.updated_at),
  revision: mark.revision
})

export async function openMarks(session, draftId, marks, run = query) {
  const plain = await readValues(session, marks.flatMap((mark) => [[mark.quote, where(session, draftId, mark.id, 'markQuote')], [mark.note, where(session, draftId, mark.id, 'markNote')]]), run)
  return marks.map((mark, i) => ({ ...mark, quote: plain[2 * i], note: plain[2 * i + 1] }))
}

const sealedValue = (sealer, session, draftId, markId, field, value) => (sealer && value !== '' ? seal(sealer, where(session, draftId, markId, field), value) : value)

const onWords = (row) => row.target === 'text'
const rowMark = (row) => ({ id: row.id, post_id: row.post_id, target: row.target, kind: row.kind, start: onWords(row) ? row.start_at : null, end: onWords(row) ? row.end_at : null, quote: row.quote, note: row.note, options: row.options, created_at: row.created_at, updated_at: row.updated_at, revision: row.revision })

const NO_RANGE = { start: 0, end: 1 }
const jsonOrNull = (value) => (value === null || value === undefined ? null : JSON.stringify(value))
const textOf = (post) => (typeof post?.text === 'string' ? post.text : '')

function postOf(draft, postId) {
  const post = (Array.isArray(draft.posts) ? draft.posts : []).find((one) => one !== null && typeof one === 'object' && one.id === postId)
  if (!post) throw new HttpError(404, POST_NOT_FOUND)
  return post
}

function anchoredRange(post, range) {
  const anchored = anchorMark(textOf(post), range)
  if (anchored.status === 'stale') throw new HttpError(409, STALE_TEXT, 'stale_text')
  return { start: anchored.start, end: anchored.end, quote: range.quote }
}

function placeQuote(post, mark) {
  if (mark.target === 'post') return ''
  if (mark.target === 'embed') {
    if (typeof post.embeddedTweet !== 'string' || post.embeddedTweet === '') throw new HttpError(409, NO_EMBED, 'stale_media')
    if (mark.embed && mark.embed !== post.embeddedTweet) throw new HttpError(409, 'The embedded post changed.', 'stale_media')
    return post.embeddedTweet
  }
  const images = Array.isArray(post.images) ? post.images.map((image) => (typeof image === 'string' ? image : image?.url)) : []
  if (!images.includes(mark.image)) throw new HttpError(409, NO_IMAGE, 'stale_media')
  return mark.image
}

export function marksTag(version, marks, markersAt) {
  const digest = createHash('md5')
    .update([...marks].sort((a, b) => (a.id < b.id ? -1 : 1)).map((mark) => `${mark.id}:${mark.updated_at}`).join('\n'))
    .update(markersAt ? `\n${markersAt}` : '')
    .digest('hex')
  return `"${version}.${digest.slice(0, 16)}"`
}

const matchesTag = (request, tag) => (request.headers.get('if-none-match') ?? '').split(',').some((one) => one.trim().replace(/^W\//, '') === tag)

async function shownWithMarker(session, mark, q, marker) {
  if (!isCustomKind(mark.kind)) return shown(mark)
  const snapshot = marker ?? (await markersOf(session, [mark.kind], q)).get(mark.kind)
  return shown(mark, snapshot)
}

export function kindsOf(marks, markers) {
  const kinds = {}
  for (const { kind } of marks) {
    const one = markKindOf(kind)
    const marker = markers.get(kind)
    if (one) kinds[kind] = { label: one.label, label_he: one.labelHe, en: one.en, he: one.he }
    else if (marker) kinds[kind] = { label: marker.label, label_he: marker.label, en: marker.ask, he: marker.ask, custom: true }
  }
  return kinds
}

export async function ownerSession(request, params) {
  const session = await requireUser(request)
  redactForViewAs(session, 'open')
  if (!isUuid(params.id)) throw notFound()
  return session
}

async function listMarks({ request, params }) {
  const session = await ownerSession(request, params)
  const { rows } = await query(READ_MARKS, [params.id, session.uid])
  const stored = rows[0]
  if (!stored) throw notFound()
  refuseUnlessOn(stored)
  refuseLocked(stored)
  const tag = marksTag(stored.version, stored.marks, stored.markers_at)
  if (matchesTag(request, tag)) return new Response(null, { status: 304, headers: { etag: tag, 'cache-control': 'no-store' } })
  const draft = await openDraft(session, stored)
  const marks = marksOf(draft.posts, await openMarks(session, params.id, stored.marks))
  const markers = await markersOf(session, marks.map((mark) => mark.kind))
  const visible = marks.map((mark) => shown(mark, markers.get(mark.kind)))
  return json({ draft_id: stored.id, version: stored.version, marks_etag: tag, marks: linkSearches(visible), kinds: kindsOf(marks, markers) }, 200, { etag: tag })
}

function linkSearches(marks) {
  const byPost = new Map()
  for (const mark of marks) {
    if (mark.target !== 'post' || mark.status !== 'ok' || !['add_embed', 'find_mine'].includes(mark.kind)) continue
    if (!byPost.has(mark.post_id)) byPost.set(mark.post_id, [])
    byPost.get(mark.post_id).push(mark)
  }
  for (const pair of byPost.values()) {
    if (pair.length !== 2 || pair[0].kind === pair[1].kind) continue
    pair[0].linked_mark_id = pair[1].id
    pair[1].linked_mark_id = pair[0].id
  }
  return marks
}

const requestConflict = () => new HttpError(409, 'This request ID was already used. Review the existing marks.', 'request_conflict')

function samePlace(draft, prior, mark) {
  if (mark.target !== 'text') return prior.quote === (mark.image ?? mark.embed ?? '')
  if (prior.quote !== mark.quote) return false
  if (prior.start === mark.start && prior.end === mark.end) return true
  const post = draft.posts?.find((one) => one?.id === mark.postId)
  const wanted = anchorMark(textOf(post), mark)
  const saved = anchorMark(textOf(post), prior)
  return wanted.status !== 'stale' && wanted.start === saved.start && wanted.end === saved.end
}

export async function openMark(q, session, draft, id) {
  const { rows } = await q(`select ${MARK_COLUMNS} from draft_marks where id = $1 and draft_id = $2 and user_id = $3`, [id, draft.id, session.uid])
  if (!rows.length) return null
  const [mark] = marksOf(draft.posts, await openMarks(session, draft.id, [rowMark(rows[0])], q))
  return shownWithMarker(session, mark, q)
}

async function claimRequest(q, draftId, requestId) {
  const claim = await q('insert into mark_requests (request_id, draft_id) values ($1, $2) on conflict (request_id) do nothing returning request_id', [requestId, draftId])
  if (!claim.rows.length) throw requestConflict()
}

async function previousRequest(q, session, draft, mark) {
  const { rows } = await q(`select ${MARK_COLUMNS} from draft_marks where id = $1 and draft_id = $2 and user_id = $3 for update`, [mark.requestId, draft.id, session.uid])
  if (!rows.length) {
    const history = await q('select id from mark_history where id = $1 and user_id = $2', [mark.requestId, session.uid])
    if (history.rows.length) throw requestConflict()
    await claimRequest(q, draft.id, mark.requestId)
    return null
  }
  const [prior] = await openMarks(session, draft.id, [rowMark(rows[0])], q)
  if (prior.post_id !== mark.postId || prior.target !== mark.target || prior.kind !== mark.kind ||
    !samePlace(draft, prior, mark) || prior.note !== mark.note ||
    prior.options?.language !== mark.options?.language || prior.options?.direction !== mark.options?.direction) throw requestConflict()
  return marksOf(draft.posts, [prior])[0]
}

async function requireRoom(q, draftId, count) {
  const { rows } = await q('select count(*)::int as mark_count from draft_marks where draft_id = $1', [draftId])
  if (Number(rows[0].mark_count) + count > MAX_MARKS) throw new HttpError(409, TOO_MANY, 'too_many')
}

export async function insertMark(q, session, draft, sealer, id, mark, marker) {
  await requireRoom(q, draft.id, 1)
  const post = postOf(draft, mark.postId)
  const range = mark.target === 'text' ? anchoredRange(post, mark) : { ...NO_RANGE, quote: placeQuote(post, mark) }
  const { rows } = await q(
    `insert into draft_marks (id, draft_id, user_id, post_id, target, kind, start_at, end_at, quote, note, options, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, coalesce($12::timestamptz, now()))
     on conflict (id) do nothing returning ${MARK_COLUMNS}`,
    [id, draft.id, session.uid, mark.postId, mark.target, mark.kind, range.start, range.end, await sealedValue(sealer, session, draft.id, id, 'markQuote', range.quote), await sealedValue(sealer, session, draft.id, id, 'markNote', mark.note), jsonOrNull(mark.options), mark.createdAt ?? null]
  )
  if (!rows.length) throw requestConflict()
  const [made] = marksOf(draft.posts, [{ ...rowMark(rows[0]), quote: range.quote, note: mark.note }])
  return shownWithMarker(session, made, q, marker)
}

async function createMark({ request, params }) {
  const session = await ownerSession(request, params)
  const mark = checkedCreate(await readJson(request))
  const sealer = await sealerFor(session)
  const id = mark.requestId ?? crypto.randomUUID()
  return json({ mark: await transaction(async (q) => {
    const stored = await lockedDraft(q, params, session)
    const draft = await openDraft(session, stored, q)
    if (mark.requestId) {
      const prior = await previousRequest(q, session, draft, mark)
      if (prior) return shownWithMarker(session, prior, q)
    }
    const marker = isCustomKind(mark.kind) ? await checkMarkerKind(q, session, mark.kind, mark.target) : null
    return insertMark(q, session, draft, sealer, id, mark, marker)
  }) }, 201)
}

function expandedRange(text, saved, word) {
  if (word.start >= saved.end || word.end <= saved.start) throw bad('Choose a word in the original mark.')
  if (word.expanded === undefined) return saved
  const range = checkedRange(checkedBody(word.expanded))
  const words = wordsOf(text)
  const left = range.start === saved.start || (range.start < saved.start && words.some(w => w.start === range.start))
  const right = range.end === saved.end || (range.end > saved.end && words.some(w => w.end === range.end))
  if (!left || !right || text.slice(range.start, range.end) !== range.quote) throw bad('Expand the original mark by whole words.')
  return range
}

function originalRange(draft, current, change) {
  const post = postOf(draft, current.post_id)
  const saved = anchoredRange(post, current)
  if (saved.start !== change.range.start || saved.end !== change.range.end || saved.quote !== change.range.quote) {
    throw new HttpError(409, STALE_TEXT, 'stale_text')
  }
  return { text: textOf(post), saved }
}

function splitRanges(draft, current, change) {
  if (current.target !== 'text' || !isCustomKind(current.kind) || change.kind !== current.kind || !change.range) {
    throw bad('Send the original custom marker, start, end and quote to remove a word.')
  }
  const { text, saved } = originalRange(draft, current, change)
  const range = expandedRange(text, saved, change.splitWord)
  const pieces = withoutWord(text, range, change.splitWord)
  if (pieces.type !== 'split') throw bad('Choose a whole word with marked words on both sides.')
  const part = ({ start, end }) => ({ start, end, quote: text.slice(start, end) })
  return { left: part(pieces.left), right: part(pieces.right) }
}

function restoredRanges(draft, current, change) {
  const { request_id: requestId, updated_at: version, ranges } = change.restore
  if (current.target !== 'text' || current.kind === 'note' || change.kind !== current.kind || !change.range || change.note !== undefined || change.options !== undefined || change.splitWord) {
    throw bad('Restore only ranges of the same joined text marker.')
  }
  if (!isUuid(requestId) || !Array.isArray(ranges) || ranges.length < 2 || ranges.length > MAX_MARKS) {
    throw bad(`Send a request ID and 2 to ${MAX_MARKS} ranges.`)
  }
  if (version !== isoOf(current.updated_at)) throw new HttpError(409, STALE_TEXT, 'stale_text')
  const { text, saved } = originalRange(draft, current, change)
  const [left, ...copies] = ranges.map(part => {
    const { start, end } = checkedBody(part)
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < saved.start || end > saved.end) throw bad('Restore ranges inside the joined mark.')
    const range = checkedRange({ start, end, quote: text.slice(start, end) })
    if (!range.quote.isWellFormed()) throw bad('Keep each character whole.')
    return range
  })
  return { left, copies, requestId }
}

function changedRanges(draft, current, change) {
  if (change.restore) return restoredRanges(draft, current, change)
  if (change.splitWord) return splitRanges(draft, current, change)
  return { left: change.range ? anchoredRange(postOf(draft, current.post_id), change.range) : null }
}

async function insertRestored(q, session, draft, sealer, current, marker, ranges) {
  await claimRequest(q, draft.id, ranges.requestId)
  await requireRoom(q, draft.id, ranges.copies.length)
  const plain = new Map()
  const parts = await Promise.all(ranges.copies.map(async range => {
    const id = crypto.randomUUID()
    plain.set(id, range.quote)
    return { id, start_at: range.start, end_at: range.end, quote: await sealedValue(sealer, session, draft.id, id, 'markQuote', range.quote) }
  }))
  const { rows } = await q(
    `insert into draft_marks (id, draft_id, user_id, post_id, target, kind, start_at, end_at, quote, note)
     select id, $1, $2, $3, 'text', $4, start_at, end_at, quote, '' from jsonb_to_recordset($5::jsonb) as r(id uuid, start_at integer, end_at integer, quote text)
     returning ${MARK_COLUMNS}`,
    [draft.id, session.uid, current.post_id, current.kind, JSON.stringify(parts)]
  )
  return marksOf(draft.posts, rows.map(row => ({ ...rowMark(row), quote: plain.get(row.id) }))).map(one => shown(one, marker))
}

async function updateMark({ request, params }) {
  const session = await ownerSession(request, params)
  const change = checkedChange(await readJson(request))
  const sealer = await sealerFor(session)
  return json(await transaction(async (q) => {
    const stored = await lockedDraft(q, params, session)
    const found = isUuid(params.markId) ? (await q(`select ${MARK_COLUMNS} from draft_marks where id = $1 and draft_id = $2 for update`, [params.markId, params.id])).rows[0] : undefined
    if (!found) throw new HttpError(404, MARK_GONE)
    const draft = await openDraft(session, stored, q)
    const [current] = await openMarks(session, params.id, [rowMark(found)], q)
    const { kind, options } = checkedAgainst(change, found.target, current)
    const ranges = changedRanges(draft, current, change)
    const marker = (ranges.right || ranges.copies || kind !== current.kind) && isCustomKind(kind) ? await checkMarkerKind(q, session, kind, found.target, current) : null
    const range = ranges.left
    const next = { ...current, kind, options, note: change.note ?? current.note, ...(range ?? {}) }
    if (needsNote(next.kind, next.note)) throw bad(NOTE_NEEDED)
    const sealField = (field, value) => sealedValue(sealer, session, params.id, found.id, field, value)
    const sets = { kind, options: jsonOrNull(options), ...(range ? { start_at: range.start, end_at: range.end, quote: await sealField('markQuote', range.quote) } : {}), ...(change.note !== undefined ? { note: await sealField('markNote', change.note) } : {}) }
    const names = Object.keys(sets)
    const { rows } = await q(
      `update draft_marks set ${names.map((name, i) => `${name} = $${i + 3}`).join(', ')}, updated_at = now() where id = $1 and draft_id = $2 returning ${MARK_COLUMNS}`,
      [found.id, params.id, ...names.map((name) => sets[name])]
    )
    if (!rows[0]) throw new HttpError(404, MARK_GONE)
    const [updated] = marksOf(draft.posts, [{ ...rowMark(rows[0]), quote: next.quote, note: next.note }])
    const mark = await shownWithMarker(session, updated, q, marker)
    if (ranges.copies) return { mark, restored_marks: await insertRestored(q, session, draft, sealer, current, marker, ranges) }
    if (!ranges.right) return { mark }
    const spec = { postId: current.post_id, target: 'text', kind, note: next.note, ...ranges.right }
    return { mark, split_mark: await insertMark(q, session, draft, sealer, crypto.randomUUID(), spec, marker) }
  }))
}

/** A mark as a client names it: its id, or id@revision for the wording the client read. */
export const isMarkRef = (value) => typeof value === 'string' && MARK_REF.test(value)
export const markRef = (mark) => `${mark.id}@${mark.revision}`

function wantedMarks(refs) {
  const wanted = new Map()
  for (const ref of refs) {
    const [, id, revision = null] = ref.toLowerCase().match(MARK_REF)
    const seen = wanted.get(id)?.revision
    if (seen && revision && seen !== revision) throw bad('ids names two revisions of the same mark.')
    wanted.set(id, { id, revision: revision ?? seen ?? null })
  }
  return [...wanted.values()]
}

async function rememberPlaces(session, draftId, kept) {
  try {
    const quotes = await readValues(session, kept.map((mark) => [mark.quote, where(session, draftId, mark.id, 'markQuote')]))
    await keepPlaces(session, draftId, kept.map((mark, i) => ({ id: mark.id, quote: quotes[i] })))
  } catch (error) {
    console.error('[marks] the place of a cleared mark was not kept', error)
  }
}

async function resolveMarks({ request, params }) {
  const session = await ownerSession(request, params)
  const body = checkedBody(await readJson(request))
  const valid = Array.isArray(body.ids) && body.ids.length >= 1 && body.ids.length <= MAX_MARKS && body.ids.every(isMarkRef)
  if (!valid) throw bad(`ids must be a list of 1 to ${MAX_MARKS} mark ids`)
  if (body.as !== undefined && !CLOSED_AS.includes(body.as)) throw bad(`as must be one of ${CLOSED_AS.join(', ')}`)
  const wanted = wantedMarks(body.ids)
  const { rows } = await query(RESOLVE_MARKS, [params.id, session.uid, JSON.stringify(wanted), body.as ?? null])
  if (rows[0].found !== 1) throw notFound()
  if (rows[0].kept) await rememberPlaces(session, params.id, rows[0].kept)
  const cleared = new Set(rows[0].cleared)
  const left = rows[0].changed.length > 0 ? (await query(STILL_OPEN, [params.id, session.uid, rows[0].changed])).rows[0] : rows[0]
  const changed = new Set(left.changed)
  const ids = wanted.map((one) => one.id)
  return json({
    cleared: ids.filter((id) => cleared.has(id)),
    not_found: ids.filter((id) => !cleared.has(id) && !changed.has(id)),
    ...(changed.size > 0 ? { changed: ids.filter((id) => changed.has(id)) } : {}),
    open: Number(left.open)
  })
}

export const markRoutes = [
  { method: 'GET', path: '/drafts/:id/marks', handler: listMarks, ci: true },
  { method: 'POST', path: '/drafts/:id/marks', handler: createMark, ci: true },
  { method: 'POST', path: '/drafts/:id/marks/resolve', handler: resolveMarks, ci: true },
  { method: 'PATCH', path: '/drafts/:id/marks/:markId', handler: updateMark, ci: true }
]
