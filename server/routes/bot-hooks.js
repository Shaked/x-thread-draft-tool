import { randomUUID } from 'node:crypto'
import { query, transaction } from '../db.js'
import { seal } from '../data-crypto.js'
import { sealerFor } from '../data-keys.js'
import { HttpError, json, readJson } from '../http.js'
import { requireSessionUser } from '../session.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { isUuid } from './drafts.js'
import { go, deliveries } from './mark-deliveries.js'
import { checkDestination, senderLocation, validSender } from '../mark-webhook.js'

const PUBLIC = 'id, label, url, is_default, updated_at'
const ACCESS = `select ${flagValueSql('off')} as marks, ${flagValueSql('off', { ff: 'hooks' })} as hooks
  from users u ${flagJoin('marks')} ${flagJoin('mark_hooks', 'hooks')} where u.id = $1 for no key update of u`
const bump = "greatest(clock_timestamp(), updated_at + interval '1 millisecond')"
const missing = () => new HttpError(404, 'Bot not found.')

async function list({ request }) {
  const { uid } = await requireSessionUser(request)
  const { rows } = await query(`select ${PUBLIC} from bot_hooks where user_id = $1 order by created_at, id`, [uid])
  return json({ hooks: rows })
}

async function remove({ request, params }) {
  const { uid } = await requireSessionUser(request)
  if (!isUuid(params.hookId)) throw missing()
  const { rows } = await query('delete from bot_hooks where user_id = $1 and id = $2 returning id', [uid, params.hookId])
  if (!rows.length) throw missing()
  return json({ removed: rows[0].id })
}

async function validatedHook(q, session, id, body, current) {
  const { label = current?.label, url = current?.url, sender_key: key, is_default: makeDefault = current?.is_default ?? false } = body
  if (typeof label !== 'string' || !label.trim() || label.trim().length > 40 || /[\r\n]/.test(label)) throw new HttpError(400, 'Give the bot a name of up to 40 characters.')
  if (typeof makeDefault !== 'boolean') throw new HttpError(400, 'Choose whether this bot is the default.')
  checkDestination(url)
  let encrypted = null
  if (key !== undefined || current?.url !== url) {
    if (!validSender(key)) throw new HttpError(400, 'Enter the sender key for this webhook.')
    const keys = await sealerFor(session, q)
    if (!keys) throw new HttpError(503, 'Cannot save sender keys until encryption is available.')
    encrypted = await seal(keys, senderLocation(session.uid, id), key)
  }
  return { label, url, makeDefault, encrypted }
}

async function save({ q, session, body, params }) {
  const uid = session.uid
  const adding = !params.hookId
  const id = adding ? randomUUID() : params.hookId.toLowerCase()
  if (!isUuid(id)) throw missing()
  const current = adding ? null : (await q(`select ${PUBLIC} from bot_hooks where user_id = $1 and id = $2 for update`, [uid, id])).rows[0]
  if (!adding && !current) throw missing()
  const { label, url, makeDefault, encrypted } = await validatedHook(q, session, id, body, current)
  const first = adding && !(await q('select 1 from bot_hooks where user_id = $1 limit 1', [uid])).rows.length
  if (makeDefault && !current?.is_default) {
    await q(`update bot_hooks set is_default = false, updated_at = ${bump} where user_id = $1 and is_default`, [uid])
  }
  const sql = adding
    ? `insert into bot_hooks (user_id, id, label, url, is_default, sender_key) values ($1,$2,$3,$4,$5,$6) returning ${PUBLIC}`
    : `update bot_hooks set label = $3, url = $4, is_default = $5, sender_key = coalesce($6, sender_key),
       updated_at = ${bump} where user_id = $1 and id = $2 returning ${PUBLIC}`
  const result = await q(sql, [uid, id, label.trim(), url, first || makeDefault, encrypted])
  return json({ hook: result.rows[0] }, adding ? 201 : 200)
}

const gated = handler => async ctx => {
  const session = await requireSessionUser(ctx.request, { draft: Boolean(ctx.params.id) })
  const body = ctx.request.method === 'GET' ? {} : await readJson(ctx.request, 16384)
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Expected a JSON object.')
  const result = await transaction(async q => {
    const { rows: [flags] } = await q(ACCESS, [session.uid])
    if (flags?.marks !== 'on' || flags.hooks !== 'on') throw new HttpError(403, 'Sending marks to a bot is off.', 'mark_hooks_off')
    return handler({ ...ctx, session, body, q })
  })
  return typeof result === 'function' ? result() : result
}

export const botHookRoutes = [
  { method: 'GET', path: '/bot-hooks', handler: list },
  { method: 'POST', path: '/bot-hooks', handler: gated(save) },
  { method: 'PATCH', path: '/bot-hooks/:hookId', handler: gated(save) },
  { method: 'DELETE', path: '/bot-hooks/:hookId', handler: remove },
  { method: 'POST', path: '/drafts/:id/marks/go', handler: gated(go) },
  { method: 'GET', path: '/drafts/:id/marks/deliveries', handler: gated(deliveries) }
]
