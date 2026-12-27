// The markers of an account (#1148, docs/plans/mark-kinds.md): mark kinds of the user's own, next to the fixed ones of src/utils/markKinds.js.
// Private to the user: every statement filters by the session's user id, and another user's marker is 404. A marker's label and ask are
// user text, sealed together as one JSON body bound to the row's id. A removed marker keeps its row (removed_at), so the marks that still
// use it keep their label and ask. "Suggest markers" asks Jev which markers the notes of the user's past marks ask for.
import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { requireUser } from '../session.js'
import { readValues, sealerFor } from '../data-keys.js'
import { seal } from '../data-crypto.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { judge } from '../judge/jev.js'
import { countJudgeCalls } from '../judge/limits.js'
import { MARK_TARGETS, customKindId, isCustomKind, markKindOf, markerIdOf } from '../../src/utils/markKinds.js'
import { MARKER_CANDIDATES } from '../../src/utils/markerCandidates.js'
import { isUuid } from './drafts.js'

const MAX_MARKERS = 20
const MAX_LABEL = 40
const MAX_ASK = 500
const MAX_NOTES = 60 // the newest notes a scan reads
const MIN_MATCHES = 2 // notes that ask for a candidate before it is suggested
const MAX_EXAMPLES = 3
const KINDS_OFF = 'Markers are not turned on for this account.'
const NO_MARKER = 'This marker does not exist.'
const NOTE_IS = 'This post is a note that a writer left on a part of their own draft, for an AI app to act on.'

// `$1` is the user's id in every statement.
const FLAG = `(select ${flagValueSql('off')} from users u ${flagJoin('mark_kinds')} where u.id = $1)`
const MARKER_COLUMNS = `jsonb_build_object('id', k.id, 'body', k.body, 'targets', k.targets, 'removed_at', k.removed_at, 'created_at', k.created_at, 'updated_at', k.updated_at)`
const READ_MARKERS = `select ${FLAG} as flag,
  coalesce((select jsonb_agg(${MARKER_COLUMNS} order by k.position, k.created_at, k.id) from custom_mark_kinds k where k.user_id = $1 and k.removed_at is null), '[]'::jsonb) as markers`
// Held for the whole change, so two adds sent together cannot pass the limit or take one label twice.
const LOCK_USER = `select ${FLAG} as flag from users o where o.id = $1 for no key update`
// What a scan reads: the kinds of the newest cleared marks (mark_history), the newest notes of cleared marks apart from them, so marks
// without a note do not hide older notes, and the open marks, with the markers they may use.
const READ_NOTES = `select ${FLAG} as flag,
  coalesce((select jsonb_agg(h.kind) from (select kind from mark_history where user_id = $1 order by resolved_at desc, id limit 500) h), '[]'::jsonb) as history,
  coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'draft_id', h.draft_id, 'note', h.note, 'at', h.resolved_at))
    from (select * from mark_history where user_id = $1 and note <> '' order by resolved_at desc, id limit ${MAX_NOTES}) h), '[]'::jsonb) as history_notes,
  coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'draft_id', m.draft_id, 'kind', m.kind, 'note', m.note, 'at', m.updated_at))
    from draft_marks m where m.user_id = $1), '[]'::jsonb) as open,
  coalesce((select jsonb_agg(${MARKER_COLUMNS}) from custom_mark_kinds k where k.user_id = $1), '[]'::jsonb) as markers`

const bad = (message) => new HttpError(400, message)
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const where = (session, markerId) => ({ userId: session.uid, draftId: '', postId: markerId, field: 'markKind' })
const noteWhere = (session, mark) => ({ userId: session.uid, draftId: String(mark.draft_id).toLowerCase(), postId: mark.id, field: 'markNote' })
const isoOf = (time) => (time ? new Date(time).toISOString() : null)
/** A candidate as the API shows it: without the question Jev is asked. */
const shownCandidate = (one) => ({ key: one.key, label: one.label, ask: one.ask, targets: one.targets })

/** The caller of a markers route: view-as is 403, because markers are the user's own text. */
async function markersSession(request) {
  const session = await requireUser(request)
  if (session.viewAs) throw new HttpError(403, 'Viewing as cannot open markers.')
  return session
}

function refuseUnlessOn(row) {
  if (row?.flag !== 'on') throw new HttpError(403, KINDS_OFF, 'mark_kinds_off')
}

function checkedText(value, name, max) {
  if (typeof value !== 'string' || value.trim().length < 1 || value.length > max) throw bad(`${name} must be a string of 1 to ${max} characters`)
  return value.trim()
}

function checkedTargets(targets) {
  if (targets === undefined) return ['text']
  const valid = Array.isArray(targets) && targets.length >= 1 && targets.every((one) => MARK_TARGETS.includes(one))
  if (!valid) throw bad(`targets must be a list of one or more of ${MARK_TARGETS.join(', ')}`)
  return MARK_TARGETS.filter((one) => targets.includes(one))
}

/** What a POST adds: { label, ask, targets, from }. `from` is the key of the suggestion it came from, or null. */
function checkedMarker(body) {
  if (!isObject(body)) throw bad('Body must be a JSON object')
  const from = body.from === undefined || body.from === null ? null : body.from
  if (from !== null && !MARKER_CANDIDATES.some((one) => one.key === from)) throw bad(`from must be one of ${MARKER_CANDIDATES.map((one) => one.key).join(', ')}`)
  return { label: checkedText(body.label, 'label', MAX_LABEL), ask: checkedText(body.ask, 'ask', MAX_ASK), targets: checkedTargets(body.targets), from }
}

/** What a PATCH changes: { label?, ask?, targets? }. */
function checkedChange(body) {
  if (!isObject(body)) throw bad('Body must be a JSON object')
  const change = {}
  if (body.label !== undefined) change.label = checkedText(body.label, 'label', MAX_LABEL)
  if (body.ask !== undefined) change.ask = checkedText(body.ask, 'ask', MAX_ASK)
  if (body.targets !== undefined) change.targets = checkedTargets(body.targets)
  if (Object.keys(change).length === 0) throw bad('Send label, ask or targets.')
  return change
}

/** The row id of a marker in a path: `custom:<id>` or the bare id. */
function rowIdOf(id) {
  const rowId = isCustomKind(id) ? markerIdOf(id) : String(id).toLowerCase()
  if (!isUuid(rowId)) throw new HttpError(404, NO_MARKER)
  return rowId
}

/** Opens the bodies of marker rows ({ id, body, targets, ... }): { id: 'custom:<id>', label, ask, targets, from, removed, ... }. */
async function openMarkers(session, rows, run = query) {
  const bodies = await readValues(session, rows.map((row) => [row.body, where(session, row.id)]), run)
  return rows.map((row, i) => {
    let body = {}
    try {
      body = JSON.parse(bodies[i])
    } catch {
      // A body that is not JSON shows as an empty marker rather than failing the whole list.
    }
    return {
      id: customKindId(row.id),
      label: typeof body.label === 'string' ? body.label : '',
      ask: typeof body.ask === 'string' ? body.ask : '',
      targets: row.targets,
      from: typeof body.from === 'string' ? body.from : null,
      removed: Boolean(row.removed_at),
      created_at: isoOf(row.created_at),
      updated_at: isoOf(row.updated_at)
    }
  })
}

/** The markers of the user among `kinds` (mark kind ids), removed ones too, by kind id: for the marks list and the MCP text. */
export async function markersOf(session, kinds, run = query) {
  const ids = [...new Set(kinds.filter(isCustomKind).map(markerIdOf))]
  if (ids.length === 0) return new Map()
  const { rows } = await run(`select k.id, k.body, k.targets, k.removed_at, k.created_at, k.updated_at from custom_mark_kinds k where k.user_id = $1 and k.id = any($2::uuid[])`, [session.uid, ids])
  return new Map((await openMarkers(session, rows, run)).map((marker) => [marker.id, marker]))
}

/** 403 with `mark_kinds` off; 400 unless `kind` is a marker of the user that is not removed and is for `target`. Runs inside the mark's
 * transaction. Only a write that gives a mark a marker comes here: marks that have one stay readable, editable and clearable with the flag off. */
export async function checkMarkerKind(q, session, kind, target) {
  const { rows } = await q(
    `select ${FLAG} as flag, (select k.targets from custom_mark_kinds k where k.id = $2 and k.user_id = $1 and k.removed_at is null) as targets`,
    [session.uid, markerIdOf(kind)]
  )
  if (rows[0]?.flag !== 'on') throw new HttpError(403, KINDS_OFF, 'mark_kinds_off')
  if (!rows[0].targets) throw bad('kind is not a marker of this account.')
  if (!rows[0].targets.includes(target)) throw bad(`This marker is not for marks on ${target === 'text' ? 'words' : `the ${target}`}.`)
}

const sealedBody = async (sealer, session, id, marker) => {
  const plain = JSON.stringify({ label: marker.label, ask: marker.ask, ...(marker.from ? { from: marker.from } : {}) })
  return sealer ? await seal(sealer, where(session, id), plain) : plain
}

function refuseTaken(markers, label, except) {
  if (markers.some((one) => one.id !== except && one.label.toLowerCase() === label.toLowerCase())) throw new HttpError(409, `A marker named "${label}" already exists.`, 'marker_exists')
}

/** GET /api/mark-kinds */
async function listMarkers({ request }) {
  const session = await markersSession(request)
  const { rows } = await query(READ_MARKERS, [session.uid])
  refuseUnlessOn(rows[0])
  return json({ markers: await openMarkers(session, rows[0].markers), candidates: MARKER_CANDIDATES.map(shownCandidate), limit: MAX_MARKERS })
}

/** POST /api/mark-kinds */
async function addMarker({ request }) {
  const session = await markersSession(request)
  const marker = checkedMarker(await readJson(request))
  const sealer = await sealerFor(session)
  const id = crypto.randomUUID()
  return json({ marker: await transaction(async (q) => {
    refuseUnlessOn((await q(LOCK_USER, [session.uid])).rows[0])
    const { rows } = await q(READ_MARKERS, [session.uid])
    const markers = await openMarkers(session, rows[0].markers, q)
    if (markers.length >= MAX_MARKERS) throw new HttpError(409, `This account has ${MAX_MARKERS} markers. Remove one first.`, 'too_many')
    refuseTaken(markers, marker.label)
    const { rows: made } = await q(
      `insert into custom_mark_kinds (id, user_id, body, targets, position) values ($1, $2, $3, $4::text[], coalesce((select max(position) + 1 from custom_mark_kinds where user_id = $2), 0))
       returning id, body, targets, removed_at, created_at, updated_at`,
      [id, session.uid, await sealedBody(sealer, session, id, marker), marker.targets]
    )
    return { ...(await openMarkers(session, [{ ...made[0], body: JSON.stringify(marker) }], q))[0] }
  }) }, 201)
}

/** PATCH /api/mark-kinds/:id */
async function changeMarker({ request, params }) {
  const session = await markersSession(request)
  const rowId = rowIdOf(params.id)
  const change = checkedChange(await readJson(request))
  const sealer = await sealerFor(session)
  return json({ marker: await transaction(async (q) => {
    refuseUnlessOn((await q(LOCK_USER, [session.uid])).rows[0])
    const { rows } = await q(READ_MARKERS, [session.uid])
    const markers = await openMarkers(session, rows[0].markers, q)
    const current = markers.find((one) => one.id === customKindId(rowId))
    if (!current) throw new HttpError(404, NO_MARKER)
    const next = { ...current, ...change }
    refuseTaken(markers, next.label, current.id)
    const { rows: changed } = await q(
      `update custom_mark_kinds set body = $3, targets = $4::text[], updated_at = now() where id = $1 and user_id = $2 returning id, body, targets, removed_at, created_at, updated_at`,
      [rowId, session.uid, await sealedBody(sealer, session, rowId, next), next.targets]
    )
    return (await openMarkers(session, [{ ...changed[0], body: JSON.stringify(next) }], q))[0]
  }) })
}

/** DELETE /api/mark-kinds/:id: the marker leaves the list and no new mark can use it; marks that use it keep their label and ask. */
async function removeMarker({ request, params }) {
  const session = await markersSession(request)
  const rowId = rowIdOf(params.id)
  const { rows } = await query(
    `with flag as (select ${FLAG} as flag),
       gone as (update custom_mark_kinds set removed_at = now() where id = $2 and user_id = $1 and removed_at is null and (select flag from flag) = 'on' returning id)
     select (select flag from flag) as flag, (select count(*)::int from gone) as removed`,
    [session.uid, rowId]
  )
  refuseUnlessOn(rows[0])
  if (rows[0].removed !== 1) throw new HttpError(404, NO_MARKER)
  return json({ removed: customKindId(rowId) })
}

/** The label of a kind for the scan's counts: a fixed kind's, a marker's, or the id. */
const labelOf = (kind, markers) => markKindOf(kind)?.label ?? markers.get(kind)?.label ?? kind

/**
 * POST /api/mark-kinds/suggest: reads the newest notes of the user's marks (cleared ones from mark_history, then open ones) and asks Jev,
 * for each note and each candidate that is not a marker yet, whether the note asks for it. Answers what was used and what to add.
 */
async function suggestMarkers({ request }) {
  const session = await markersSession(request)
  const { rows } = await query(READ_NOTES, [session.uid])
  refuseUnlessOn(rows[0])
  const kinds = [...rows[0].history, ...rows[0].open.map((mark) => mark.kind)]
  const markers = new Map((await openMarkers(session, rows[0].markers)).map((one) => [one.id, one]))
  const counts = new Map()
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  const kindsUsed = [...counts].map(([kind, count]) => ({ kind, label: labelOf(kind, markers), count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  const newest = [...rows[0].history_notes, ...rows[0].open].filter((mark) => mark.note !== '').sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, MAX_NOTES)
  const notes = (await readValues(session, newest.map((mark) => [mark.note, noteWhere(session, mark)]))).filter((note) => note.trim() !== '')
  const taken = new Set([...markers.values()].filter((one) => !one.removed).map((one) => one.from))
  const candidates = MARKER_CANDIDATES.filter((one) => !taken.has(one.key))
  const result = { marks: kinds.length, scanned: notes.length, kinds_used: kindsUsed, suggestions: [], unmatched: notes.length }
  if (notes.length === 0 || candidates.length === 0) return json(result)
  const answers = await judge({
    threads: notes.map((text) => [{ text }]),
    questions: notes.flatMap((_, thread) => candidates.map((one) => ({ id: `${one.key}#${thread}`, question: `${NOTE_IS} ${one.question}`, thread, posts: [0] }))),
    count: (calls) => countJudgeCalls(session.uid, calls)
  })
  const matched = new Map(candidates.map((one) => [one.key, new Set()]))
  for (const answer of answers) {
    if (answer.result !== 'pass') continue
    const [key, thread] = String(answer.id).split('#')
    matched.get(key)?.add(Number(thread))
  }
  const anyMatch = new Set([...matched.values()].flatMap((threads) => [...threads]))
  result.unmatched = notes.length - anyMatch.size
  result.suggestions = candidates
    .map((one) => ({ ...shownCandidate(one), matches: matched.get(one.key).size, examples: [...matched.get(one.key)].sort((a, b) => a - b).slice(0, MAX_EXAMPLES).map((thread) => notes[thread]) }))
    .filter((one) => one.matches >= MIN_MATCHES)
    .sort((a, b) => b.matches - a.matches)
  return json(result)
}

export const markKindRoutes = [
  { method: 'GET', path: '/mark-kinds', handler: listMarkers },
  { method: 'POST', path: '/mark-kinds', handler: addMarker },
  { method: 'POST', path: '/mark-kinds/suggest', handler: suggestMarkers },
  { method: 'PATCH', path: '/mark-kinds/:id', handler: changeMarker },
  { method: 'DELETE', path: '/mark-kinds/:id', handler: removeMarker }
]
