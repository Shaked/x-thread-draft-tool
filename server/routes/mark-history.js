import { query, transaction } from '../db.js'
import { HttpError, json, readOptionalJson } from '../http.js'
import { openDraft, sealerFor } from '../data-keys.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { openKept, placeNow } from '../mark-history.js'
import { markersOf } from './mark-kinds.js'
import { FLAG, checkedCreate, insertMark, kindsOf, lockedDraft, openMark, ownerSession, refuseLocked, refuseUnlessOn } from './marks.js'
import { isUuid, notFound } from './drafts.js'

const PAGE = 20
const MAX_PAGE = 100
const NOT_KEPT = 'This mark is not in the history of this draft.'
const CHOOSE_PLACE = 'What this mark was on changed. Choose a new place for it.'
const HISTORY_OFF = 'Mark history is not turned on for this account.'

const KINDS_FLAG = `(select ${flagValueSql('off')} from users u ${flagJoin('mark_kinds')} where u.id = d.user_id) as kinds_flag`
const KEPT = `from mark_history h where h.draft_id = d.id and h.user_id = d.user_id and h.closed_as is distinct from 'cleanup'`
const READ_HISTORY = `select d.id, d.title, d.posts, d.locked, ${FLAG}, ${KINDS_FLAG},
  (select count(*)::int ${KEPT}) as total,
  coalesce((select jsonb_agg(p order by p.resolved_at desc, p.id) from (select h.* ${KEPT} order by h.resolved_at desc, h.id limit $3 offset $4) p), '[]'::jsonb) as history
  from drafts d where d.id = $1 and d.user_id = $2`
const LOCK_KEPT = `select h.*, h.created_at::text as made_at, ${KINDS_FLAG} from drafts d left join mark_history h on h.draft_id = d.id and h.user_id = d.user_id and h.id = $3 and h.closed_as is distinct from 'cleanup'
  where d.id = $1 and d.user_id = $2`

const isoOf = (time) => new Date(time).toISOString()
const shown = (row, now, marker) => ({
  id: row.id,
  closed_as: row.closed_as ?? 'unknown',
  post_id: row.post_id,
  post_index: now.post_index,
  target: row.target,
  kind: row.kind,
  ...(marker ? { marker } : {}),
  note: row.note,
  options: row.options ?? null,
  place: now.place,
  quote: now.quote ?? now.image ?? now.embed ?? null,
  image_index: now.image_index ?? null,
  created_at: isoOf(row.created_at),
  closed_at: isoOf(row.resolved_at)
})

function wholeNumber(params, name, fallback, min, max) {
  const value = params.get(name)
  if (value === null) return fallback
  if (!/^\d{1,6}$/.test(value) || Number(value) < min || Number(value) > max) throw new HttpError(400, `${name} must be a whole number from ${min} to ${max}`)
  return Number(value)
}

const refuseKindsOff = (row) => {
  if (row.kinds_flag !== 'on') throw new HttpError(403, HISTORY_OFF, 'mark_kinds_off')
}

async function listHistory({ request, params, url }) {
  const session = await ownerSession(request, params)
  const search = url.searchParams
  const limit = wholeNumber(search, 'limit', PAGE, 1, MAX_PAGE)
  const offset = wholeNumber(search, 'offset', 0, 0, 999_999)
  const stored = (await query(READ_HISTORY, [params.id, session.uid, limit, offset])).rows[0]
  if (!stored) throw notFound()
  refuseUnlessOn(stored)
  refuseKindsOff(stored)
  refuseLocked(stored)
  const draft = await openDraft(session, stored)
  const rows = await openKept(session, params.id, stored.history)
  const markers = await markersOf(session, rows.map((row) => row.kind))
  return json({
    draft_id: stored.id,
    marks: rows.map((row) => shown(row, placeNow(draft.posts, row), markers.get(row.kind))),
    kinds: kindsOf(rows, markers),
    total: stored.total,
    more: offset + rows.length < stored.total
  })
}

function newPlace(body, row) {
  const { post_id, start, end, quote, image, embed, ...rest } = body
  const extra = Object.keys(rest)
  if (extra.length > 0) throw new HttpError(400, 'Send only the new place: post_id, with start, end and quote, image or embed.')
  return checkedCreate({ post_id, start, end, quote, image, embed, target: row.target, kind: row.kind, note: row.note, options: row.options ?? undefined })
}

function oldPlace(row, posts) {
  const now = placeNow(posts, row)
  if (now.place !== 'ok' && now.place !== 'moved') throw new HttpError(409, CHOOSE_PLACE, 'place_needed')
  return { postId: row.post_id, target: row.target, kind: row.kind, note: row.note, options: row.options, start: now.start, end: now.end, quote: now.quote, image: now.image, embed: now.embed }
}

async function reopenMark({ request, params }) {
  const session = await ownerSession(request, params)
  const body = (await readOptionalJson(request)) ?? {}
  if (typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Body must be a JSON object')
  if (!isUuid(params.markId)) throw new HttpError(404, NOT_KEPT)
  const markId = params.markId.toLowerCase()
  const sealer = await sealerFor(session)
  return json({ mark: await transaction(async (q) => {
    const stored = await lockedDraft(q, params, session)
    const draft = await openDraft(session, stored, q)
    const found = (await q(LOCK_KEPT, [params.id, session.uid, markId])).rows[0]
    refuseKindsOff(found)
    if (found.id === null) {
      const open = await openMark(q, session, draft, markId)
      if (!open) throw new HttpError(404, NOT_KEPT)
      return open
    }
    const [row] = await openKept(session, params.id, [found], q)
    const place = Object.keys(body).length > 0 ? newPlace(body, row) : oldPlace(row, draft.posts)
    const mark = await insertMark(q, session, draft, sealer, markId, { ...place, createdAt: found.made_at })
    await q('delete from mark_history where id = $1 and draft_id = $2 and user_id = $3', [markId, params.id, session.uid])
    return mark
  }) })
}

export const markHistoryRoutes = [
  { method: 'GET', path: '/drafts/:id/marks/history', handler: listHistory },
  { method: 'POST', path: '/drafts/:id/marks/:markId/reopen', handler: reopenMark }
]
