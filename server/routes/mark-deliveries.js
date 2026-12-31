import { goDetails, webhookOutcome } from '../../src/utils/goDetails.js'
import { noteGo } from '../perf.js'
import { query } from '../db.js'
import { HttpError, json } from '../http.js'
import { sendWebhook } from '../mark-webhook.js'
import { isUuid, notFound } from './drafts.js'
import { MAX_MARKS, READ_MARKS, markRef, marksTag } from './marks.js'

const PUBLIC = 'id, draft_id, request_id, bot_hook_id, bot_label, mark_ids, version, status, http_status, error_code, created_at, finished_at'
function stale(code = 'stale_selection') {
  noteGo(code)
  return new HttpError(409, goDetails[code], code)
}

function selection(body) {
  const { mark_ids: ids, request_id: requestId, bot_hook_id: hook, version, marks_etag, hook_updated_at, resend_of } = body
  if (!isUuid(requestId) || !isUuid(hook) || (resend_of !== undefined && !isUuid(resend_of))) {
    throw new HttpError(400, 'A valid bot, request ID and any prior delivery ID are required.')
  }
  if (!Number.isInteger(version) || version <= 0 || typeof marks_etag !== 'string' || !marks_etag || typeof hook_updated_at !== 'string') {
    throw new HttpError(400, 'Include the draft version, marks ETag and bot revision.')
  }
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_MARKS || !ids.every(isUuid)) {
    throw new HttpError(400, `Select 1 to ${MAX_MARKS} open marks.`)
  }
  const mark_ids = ids.map(id => id.toLowerCase()).sort()
  if (new Set(mark_ids).size !== mark_ids.length) throw new HttpError(400, 'Select each mark only once.')
  return { bot_hook_id: hook.toLowerCase(), request_id: requestId.toLowerCase(), version, marks_etag, hook_updated_at, mark_ids, resend_of: resend_of?.toLowerCase() ?? null }
}

async function lockDraft(q, uid, id) {
  if (!isUuid(id)) throw notFound()
  const { rows: [draft] } = await q('select locked, is_published from drafts where id = $1 and user_id = $2 for update', [id, uid])
  if (!draft) throw notFound()
  if (draft.locked || draft.is_published) throw stale('read_only')
  await q(`update mark_hook_deliveries set status = 'unknown', error_code = 'interrupted', finished_at = now()
    where user_id = $1 and draft_id = $2 and status = 'pending' and created_at < clock_timestamp() - interval '15 seconds'`, [uid, id])
}

export async function deliveries({ q, session, params, url }) {
  const id = params.id
  const request = url.searchParams.get('request_id')
  if (request !== null && !isUuid(request)) throw new HttpError(400, 'Invalid request ID.')
  await lockDraft(q, session.uid, id)
  const { rows } = await q(`select ${PUBLIC} from mark_hook_deliveries where user_id = $1 and draft_id = $2
    and ($3::uuid is null or id = (select delivery_id from mark_hook_requests where user_id = $1 and request_id = $3))
    order by created_at desc limit 20`, [session.uid, id, request])
  return json({ deliveries: rows })
}

async function priorDelivery(q, uid, id, spec) {
  const { rows: [prior] } = await q(`select ${PUBLIC}, created_at > clock_timestamp() - interval '60 seconds' and (status = 'pending' or marks_etag = $5) as recent
    from mark_hook_deliveries where user_id = $1 and draft_id = $2 and bot_hook_id = $3 and mark_ids = $4::uuid[]
    order by created_at desc limit 1`, [uid, id, spec.bot_hook_id, spec.mark_ids, spec.marks_etag])
  if (spec.resend_of) {
    if (prior?.id !== spec.resend_of || prior.status !== 'unknown') throw stale()
    return null
  }
  if (!prior || prior.status === 'failed' || (!prior.recent && prior.status !== 'unknown')) return null
  delete prior.recent
  return prior
}

async function deliver(session, delivery, marks) {
  const { rows: [hook] } = await query(`select h.id, h.url, h.sender_key from bot_hooks h
    join mark_hook_deliveries d on h.id = d.bot_hook_id and h.user_id = d.user_id and h.updated_at = d.hook_updated_at
    where d.user_id = $1 and d.id = $2 and d.status = 'pending'`, [session.uid, delivery.id])
  const result = hook ? await sendWebhook(session, hook, { ...delivery, marks }) : { status: 'failed', error: 'bot_changed' }
  const { rows: [saved] } = await query(`update mark_hook_deliveries set status = $3, http_status = $4, error_code = $5, finished_at = clock_timestamp()
    where user_id = $1 and id = $2 and status = 'pending' returning ${PUBLIC}`,
  [session.uid, delivery.id, result.status, result.http ?? null, result.error ?? null])
  if (!saved) throw stale('interrupted')
  noteGo(webhookOutcome(saved), result.http)
  return json({ delivery: saved })
}

export async function go({ q, session, params, body }) {
  const { uid } = session
  const id = params.id.toLowerCase()
  const spec = selection(body)
  const { bot_hook_id, request_id, mark_ids, version, marks_etag, hook_updated_at, resend_of } = spec
  await lockDraft(q, uid, id)
  const input = JSON.stringify({ ...spec, draft_id: id })
  const { rows: [existing] } = await q(`select delivery_id, input = $3::jsonb as matches from mark_hook_requests
    where user_id = $1 and request_id = $2`, [uid, request_id, input])
  if (existing) {
    if (!existing.matches) throw stale('duplicate')
    const { rows: [delivery] } = await q(`select ${PUBLIC} from mark_hook_deliveries where user_id = $1 and draft_id = $2 and id = $3`, [uid, id, existing.delivery_id])
    if (!delivery) throw notFound()
    return json({ delivery })
  }

  const { rows: [hook] } = await q('select label, updated_at from bot_hooks where user_id = $1 and id = $2 for share', [uid, bot_hook_id])
  if (!hook) throw new HttpError(404, 'Bot not found.')
  const { rows: [draft] } = await q(READ_MARKS, [id, uid])
  const open = new Map(draft.marks.map(mark => [mark.id, mark]))
  if (!mark_ids.every(mark => open.has(mark))) throw new HttpError(404, 'A selected mark was not found on this draft.')
  if (draft.version !== version) throw stale('stale_draft')
  const revision = marksTag(version, draft.marks, draft.markers_at)
  if (revision !== marks_etag) throw stale(marks_etag === 'W/' + revision ? 'stale_tag' : 'stale_marks')
  if (new Date(hook.updated_at).toISOString() !== hook_updated_at) throw stale('stale_bot')

  const prior = await priorDelivery(q, uid, id, spec)
  let delivery = prior
  if (!prior) {
    const { rows: [limit] } = await q(`select ceil(extract(epoch from recent[10] + interval '10 minutes' - clock_timestamp()))::int as wait
      from mark_hook_limits where user_id = $1`, [uid])
    if (limit?.wait > 0) {
      return json({ error: `Send limit reached. Try again in ${limit.wait} seconds.`, code: 'rate_limited' }, 429, { 'retry-after': String(limit.wait) })
    }
    await q(`insert into mark_hook_limits (user_id, recent) values ($1, array[clock_timestamp()])
      on conflict (user_id) do update set recent = array_prepend(clock_timestamp(), mark_hook_limits.recent[1:9])`, [uid])
    const made = await q(`insert into mark_hook_deliveries
      (user_id, draft_id, bot_hook_id, bot_label, request_id, version, marks_etag, hook_updated_at, mark_ids, resend_of, status)
      select $1,$2,id,label,$4,$5,$6,updated_at,$7,$8,'pending' from bot_hooks where user_id = $1 and id = $3 returning ${PUBLIC}`,
    [uid, id, bot_hook_id, request_id, version, marks_etag, mark_ids, resend_of])
    delivery = made.rows[0]
  }
  await q('insert into mark_hook_requests (user_id, request_id, delivery_id, input) values ($1,$2,$3,$4)', [uid, request_id, delivery.id, input])
  return prior ? json({ delivery }) : () => deliver(session, delivery, mark_ids.map(mark => markRef(open.get(mark))))
}
