import { createHash } from 'node:crypto'
import { query, transaction } from '../db.js'
import { HttpError, json, readJson, readOptionalJson } from '../http.js'
import { requireUser } from '../session.js'
import { readValues, sealerFor } from '../data-keys.js'
import { seal } from '../data-crypto.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { MARKER_SEEDS, MARK_KINDS, MARK_TARGETS, TEXT_KIND_IDS, customKindId, isCustomKind, markKindOf, markerIdOf } from '../../src/utils/markKinds.js'
import { MARKER_CANDIDATES } from '../../src/utils/markerCandidates.js'
import { scanMarkers } from '../judge/marker-scan.js'
import { isUuid } from './drafts.js'

const MAX_MARKERS = 20
const MAX_LABEL = 40
const MAX_ASK = 500
const NO_MARKER = 'This marker does not exist.'
const FLAG = `(select ${flagValueSql('off')} from users u ${flagJoin('mark_kinds')} where u.id = $1)`
const LOCK_USER = `select ${FLAG} as flag from users o where o.id = $1 for no key update`
const FIELDS = 'id, body, targets, removed_at, created_at, updated_at'
const READ_ACTIVE = `select ${FIELDS} from custom_mark_kinds where user_id = $1 and removed_at is null order by position, created_at, id`
const readCatalog = (notes) => {
  const fields = notes ? ', id, target, note, created_at' : ''
  return `with eligible as (
    select m.* from (
      select draft_id, kind${fields} from draft_marks where user_id = $1
      union all
      select draft_id, kind${fields} from mark_history where user_id = $1
    ) m join drafts d on d.id = m.draft_id where d.user_id = $1 and not d.locked
  ), usage as (select kind, count(*)::int as count from eligible group by kind)
  select ${FLAG} as flag,
    coalesce((select jsonb_agg(u) from usage u), '[]'::jsonb) as counts,
    coalesce((select jsonb_agg(k order by k.position, k.created_at, k.id) from custom_mark_kinds k
      where k.user_id = $1 and (k.removed_at is null or 'custom:' || k.id::text in (select kind from usage))), '[]'::jsonb) as markers
    ${notes ? ", coalesce((select jsonb_agg(m order by m.created_at, m.id) from eligible m where m.note <> ''), '[]'::jsonb) as notes" : ''}`
}

const bad = (message) => new HttpError(400, message)
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const where = (session, id) => ({ userId: session.uid, draftId: '', postId: id, field: 'markKind' })
const noteWhere = (session, mark) => ({ userId: session.uid, draftId: mark.draft_id, postId: mark.id, field: 'markNote' })
const isoOf = (time) => (time ? new Date(time).toISOString() : null)
const conflict = () => new HttpError(409, 'This request already saved a different marker. Reload markers before trying again.', 'request_conflict')

async function markersSession(request) {
  const session = await requireUser(request)
  if (session.viewAs) throw new HttpError(403, 'Viewing as cannot open markers.')
  return session
}

function refuseUnlessOn(row) {
  if (row?.flag !== 'on') throw new HttpError(403, 'Markers are not turned on for this account.', 'mark_kinds_off')
}

function checkedText(value, name, max) {
  if (typeof value !== 'string' || value.trim().length < 1 || value.length > max) throw bad(`${name} must be a string of 1 to ${max} characters`)
  return value.trim()
}

function checkedTargets(targets) {
  const valid = Array.isArray(targets) && targets.length >= 1 && targets.every((one) => MARK_TARGETS.includes(one))
  if (!valid) throw bad(`targets must be a list of one or more of ${MARK_TARGETS.join(', ')}`)
  return MARK_TARGETS.filter((one) => targets.includes(one))
}

function checkedFields(body, create) {
  if (!isObject(body)) throw bad('Body must be a JSON object')
  const fields = {}
  if (create || body.label !== undefined) fields.label = checkedText(body.label, 'label', MAX_LABEL)
  if (create || body.ask !== undefined) fields.ask = checkedText(body.ask, 'ask', MAX_ASK)
  if (body.targets !== undefined) fields.targets = checkedTargets(body.targets)
  if (body.color !== undefined) {
    if (typeof body.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(body.color)) throw bad('color must use #rrggbb.')
    fields.color = body.color.toLowerCase()
  }
  if (Object.keys(fields).length === 0) throw bad('Send label, ask, color or targets.')
  return fields
}

function checkedMarker(body) {
  const fields = checkedFields(body, true)
  const { slot = null, from = null } = body
  if (slot !== null && !TEXT_KIND_IDS.includes(slot)) throw bad('slot must name one of the five text markers.')
  if (from !== null && !(typeof from === 'string' && (/^note:[0-9a-f]{24}$/.test(from) || MARKER_CANDIDATES.some((one) => one.key === from)))) throw bad('from must be the key of a marker suggestion.')
  return { targets: ['text'], color: MARKER_SEEDS[slot ?? 'custom'], ...fields, slot, from }
}

function newId(session, requestId) {
  if (requestId === undefined) return crypto.randomUUID()
  if (!isUuid(requestId)) throw bad('request_id must be a UUID.')
  const hex = createHash('sha256').update(`marker/${session.uid}/${requestId.toLowerCase()}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function markerForPath(markers, id) {
  const bare = isCustomKind(id) ? markerIdOf(id) : String(id).toLowerCase()
  const wanted = customKindId(bare)
  const current = markers.find((one) => one.id === wanted || one.kind === wanted)
  if (!current) throw new HttpError(404, NO_MARKER)
  return current
}

function shown(row, body) {
  const slot = body.slot ?? null
  const kind = customKindId(row.id)
  return {
    id: body.id ?? kind,
    kind,
    version: body.version ?? 1,
    slot,
    color: body.color ?? MARKER_SEEDS[slot ?? 'custom'],
    label: body.label,
    ask: body.ask,
    targets: row.targets,
    from: body.from ?? null,
    removed: Boolean(row.removed_at),
    created_at: isoOf(row.created_at),
    updated_at: isoOf(row.updated_at)
  }
}

async function openMarkers(session, rows, run = query) {
  const bodies = await readValues(session, rows.map((row) => [row.body, where(session, row.id)]), run)
  return rows.map((row, i) => {
    try {
      const body = JSON.parse(bodies[i])
      if (typeof body?.label === 'string' && typeof body?.ask === 'string') return shown(row, body)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
    return shown(row, { label: '', ask: '' })
  })
}

export async function markersOf(session, kinds, run = query) {
  const ids = [...new Set(kinds.filter(isCustomKind).map(markerIdOf))]
  if (ids.length === 0) return new Map()
  const { rows } = await run(`select ${FIELDS} from custom_mark_kinds where user_id = $1 and id = any($2::uuid[])`, [session.uid, ids])
  return new Map((await openMarkers(session, rows, run)).map((marker) => [marker.kind, marker]))
}

export async function checkMarkerKind(q, session, kind, target, existing) {
  const { rows } = await q(
    `select ${FLAG} as flag, (select to_jsonb(k) from custom_mark_kinds k where k.id = $2 and k.user_id = $1 and (k.removed_at is null or $3) for share) as marker`,
    [session.uid, markerIdOf(kind), existing?.kind === kind && existing?.target === target]
  )
  refuseUnlessOn(rows[0])
  const row = rows[0].marker
  if (!row) throw bad('kind is not an active marker of this account. Reload markers and try again.')
  if (!row.targets.includes(target)) throw bad(`This marker is not for marks on ${target === 'text' ? 'words' : `the ${target}`}.`)
  return (await openMarkers(session, [row], q))[0]
}

function checkAvailable(markers, marker) {
  const others = markers.filter((one) => one.id !== marker.id)
  if (marker.slot) {
    if (marker.targets.length !== 1 || marker.targets[0] !== 'text') throw bad('A replacement for a text marker can only mark words.')
    if (others.some((one) => one.slot === marker.slot)) throw new HttpError(409, 'This marker already has a replacement. Edit it or restore the default.', 'slot_taken')
  } else if (others.filter((one) => !one.slot).length >= MAX_MARKERS) {
    throw new HttpError(409, `This account has ${MAX_MARKERS} custom markers. Remove one first.`, 'too_many')
  }
  const sameName = (one) => one.label.toLowerCase() === marker.label.toLowerCase()
  if (others.some(sameName) || MARK_KINDS.some((one) => one.id !== marker.slot && sameName(one))) throw new HttpError(409, `A marker named "${marker.label}" already exists.`, 'marker_exists')
}

const sameFields = (current, fields) => Object.entries(fields).every(([key, value]) => JSON.stringify(current[key]) === JSON.stringify(value))

async function saveRevision(q, session, sealer, rowId, marker, retired) {
  const { id, version, label, ask, slot, color, from } = marker
  const plain = JSON.stringify({ id, version, label, ask, slot, color, from })
  const sealed = sealer ? await seal(sealer, where(session, rowId), plain) : plain
  const { rows } = await q(
    `insert into custom_mark_kinds (id, user_id, body, targets, position, created_at)
     values ($1, $2, $3, $4::text[], coalesce($5::int, (select max(position) + 1 from custom_mark_kinds where user_id = $2), 0), coalesce($6::timestamptz, now()))
     on conflict (id) do nothing returning ${FIELDS}`,
    [rowId, session.uid, sealed, marker.targets, retired?.position ?? null, retired?.created_at ?? null]
  )
  if (!rows[0]) throw conflict()
  return shown(rows[0], marker)
}

async function retire(q, session, current) {
  const { rows } = await q(
    'update custom_mark_kinds set removed_at = now(), updated_at = now() where id = $1 and user_id = $2 and removed_at is null returning position, created_at',
    [markerIdOf(current.kind), session.uid]
  )
  if (!rows[0]) throw new HttpError(404, NO_MARKER)
  return rows[0]
}

function writeMarkers(session, change) {
  return transaction(async (q) => {
    refuseUnlessOn((await q(LOCK_USER, [session.uid])).rows[0])
    const { rows } = await q(READ_ACTIVE, [session.uid])
    return change(q, await openMarkers(session, rows, q))
  })
}

async function addMarker({ request }) {
  const session = await markersSession(request)
  const body = await readJson(request)
  const marker = checkedMarker(body)
  const rowId = newId(session, body.request_id)
  const sealer = await sealerFor(session)
  const made = await writeMarkers(session, async (q, markers) => {
    const prior = markers.find((one) => one.id === customKindId(rowId))
    if (prior) {
      if (!sameFields(prior, marker)) throw conflict()
      return prior
    }
    checkAvailable(markers, marker)
    return saveRevision(q, session, sealer, rowId, marker)
  })
  return json({ marker: made }, 201)
}

async function changeMarker({ request, params }) {
  const session = await markersSession(request)
  const body = await readJson(request)
  const fields = checkedFields(body, false)
  if (body.version !== undefined && (!Number.isInteger(body.version) || body.version < 1)) throw bad('version must be a positive integer.')
  const sealer = await sealerFor(session)
  const marker = await writeMarkers(session, async (q, markers) => {
    const current = markerForPath(markers, params.id)
    if (body.slot !== undefined && body.slot !== current.slot) throw bad('A marker cannot move to another slot.')
    if (sameFields(current, fields)) return current
    if (body.version !== undefined && body.version !== current.version) throw conflict()
    const next = { ...current, ...fields, version: current.version + 1 }
    checkAvailable(markers, next)
    return saveRevision(q, session, sealer, crypto.randomUUID(), next, await retire(q, session, current))
  })
  return json({ marker })
}

async function removeMarker({ request, params }) {
  const session = await markersSession(request)
  const removed = await writeMarkers(session, async (q, markers) => {
    const current = markerForPath(markers, params.id)
    await retire(q, session, current)
    return current.id
  })
  return json({ removed })
}

function ranked(counts, markers) {
  const byKind = new Map(markers.map((marker) => [marker.kind, marker]))
  return counts.map(({ kind, count }) => {
    const marker = byKind.get(kind)
    if (!marker) return { kind, count, label: markKindOf(kind)?.label ?? kind, source: 'default' }
    return { kind, count, marker_id: marker.id, label: marker.label, color: marker.color, source: marker.slot ? 'override' : 'custom', slot: marker.slot }
  }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label) || a.kind.localeCompare(b.kind))
}

async function catalog(session, scan) {
  const { rows } = await query(readCatalog(scan), [session.uid])
  refuseUnlessOn(rows[0])
  const markers = await openMarkers(session, rows[0].markers)
  const counts = rows[0].counts
  const marks = counts.reduce((total, one) => total + one.count, 0)
  const result = { markers: markers.filter((one) => !one.removed), marks, kinds_used: ranked(counts, markers) }
  if (!scan) return result
  const stored = rows[0].notes
  const notes = await readValues(session, stored.map((mark) => [mark.note, noteWhere(session, mark)]))
  return { ...result, notes: stored.map(({ id, kind, target }, i) => ({ id, kind, target, text: notes[i] })).filter((note) => note.text.trim()) }
}

async function listMarkers({ request }) {
  const session = await markersSession(request)
  const candidates = MARKER_CANDIDATES.map(({ key, label, ask, targets }) => ({ key, label, ask, targets }))
  return json({ ...await catalog(session, false), candidates, limit: MAX_MARKERS })
}

async function suggestMarkers({ request }) {
  const session = await markersSession(request)
  const body = await readOptionalJson(request)
  if (body !== undefined && !isObject(body)) throw bad('Body must be a JSON object')
  const { marks, kinds_used, markers, notes } = await catalog(session, true)
  return json({ marks, kinds_used, ...await scanMarkers(session.uid, notes, markers, kinds_used, body?.cursor) })
}

export const markKindRoutes = [
  { method: 'GET', path: '/mark-kinds', handler: listMarkers },
  { method: 'POST', path: '/mark-kinds', handler: addMarker },
  { method: 'POST', path: '/mark-kinds/suggest', handler: suggestMarkers },
  { method: 'PATCH', path: '/mark-kinds/:id', handler: changeMarker },
  { method: 'DELETE', path: '/mark-kinds/:id', handler: removeMarker }
]
