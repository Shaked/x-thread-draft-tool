// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('idb-keyval', () => ({ del: vi.fn(async () => {}) }))
vi.mock('../../server/remote-image.js', () => ({ fetchRemoteImage: vi.fn() }))

import { flushMetrics } from '../../server/metrics/record.js'
import { eventsView, eventsParams } from '../../server/metrics/summary.js'
import { describeOperation } from '../../server/metrics/operations.js'
import { reportToolCall } from '../../server/metrics/posthog.js'
import { resetSealingGate } from '../../server/data-keys.js'
import { call, carol, carolToken, db } from './helpers/lock-draft.js'
import { body, draft, list, made, marksPath, patch, POSTS, resolve, setFlag } from './helpers/marks.js'
import { send, useMarkersSetup } from './helpers/marker-kinds.js'

useMarkersSetup()

const endpoint = 'https://api2.cursor.sh/automations/webhook/'
const input = { label: 'Editor', url: endpoint + 'hello', sender_key: 'test-only-value' }
const configure = (changes = {}, options) => send('/bot-hooks', { method: 'POST', body: { ...input, ...changes }, ...options })
const edit = (hook, body, options) => send('/bot-hooks/' + hook.id, { method: 'PATCH', body, ...options })
const remove = (hook, options) => send('/bot-hooks/' + hook.id, { method: 'DELETE', ...options })
const go = (data, options) => send(marksPath() + '/go', { method: 'POST', body: data, ...options })
const history = (query = '', options) => send(marksPath() + '/deliveries' + query, options)
const fresh = spec => ({ ...spec, request_id: crypto.randomUUID() })

async function select(hook, ids) {
  const res = await list()
  const { marks, version } = await res.json()
  return fresh({ bot_hook_id: hook.id, hook_updated_at: hook.updated_at, version, marks_etag: res.headers.get('etag'), mark_ids: ids ?? marks.map(item => item.id) })
}

async function ready() {
  const { hook } = await configure()
  await made(body('p1', 'brave'))
  await made({ post_id: 'p1', target: 'post', kind: 'post_length', note: 'Five more characters' })
  return select(hook)
}

const webhook = vi.fn()

beforeEach(async () => {
  webhook.mockReset().mockImplementation(async () => new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', webhook)
  await db.pg.query("insert into feature_flags (name,audience,value) values ('mark_hooks','all','on') on conflict (name) do update set audience='all',value='on'")
})

it('keeps one default, binds encrypted keys to a hook, and never returns the key', async () => {
  const { hook: first } = await configure()
  expect(first.is_default).toBe(true)
  const { hook: second } = await configure({ label: 'Editor 2', url: endpoint + 'second', is_default: true })
  const hooks = (await send('/bot-hooks')).hooks
  expect(hooks.map(h => h.is_default)).toEqual([false, true])
  expect(hooks[0]).not.toHaveProperty('sender_key')
  expect(JSON.stringify([first, second, hooks])).not.toContain(input.sender_key)
  const stored = (await db.pg.query('select sender_key from bot_hooks')).rows
  expect(stored.every(row => row.sender_key.startsWith('xenc1:'))).toBe(true)
  expect(stored[0].sender_key).not.toBe(stored[1].sender_key)
  expect((await edit(second, { url: input.url })).status).toBe(400)
  expect((await edit(second, { label: 'Other' })).hook.label).toBe('Other')
  await db.pg.query('update bot_hooks set sender_key = (select sender_key from bot_hooks where id = $1) where id = $2', [second.id, first.id])
  await made(body('p1', 'brave'))
  expect((await go(await select(hooks[0]))).delivery.status).toBe('failed')
  expect(webhook).not.toHaveBeenCalled()
  await remove(second)
  expect((await send('/bot-hooks')).hooks.map(h => h.is_default)).toEqual([false])
})

it('refuses untrusted destinations and fails closed when sealing is off', async () => {
  for (const url of ['http://api2.cursor.sh/automations/webhook/id', endpoint + '../other', endpoint + 'a?b', endpoint + 'x#y', endpoint + 'a%2fb', ...['evil.test', 'me@api2.cursor.sh', 'api2.cursor.sh:443', 'api2.cursor.sh.other.test'].map(host => input.url.replace('api2.cursor.sh', host))]) {
    expect((await configure({ url })).status).toBe(400)
  }
  delete process.env.DRAFT_MASTER_KEY_1
  resetSealingGate()
  expect((await configure()).status).toBe(503)
  expect((await send('/bot-hooks')).hooks).toEqual([])
})

it('sends only the selected pointers with the replacement key, never follows redirects or clears marks', async () => {
  const spec = await ready()
  const { hook } = await configure({ label: 'Copy', url: endpoint + 'copy' })
  const { hook: changed } = await edit(hook, { sender_key: 'replacement' })
  const selected = await select(changed, spec.mark_ids.slice(1))
  const result = await go(selected)
  expect(result).toMatchObject({ status: 200, delivery: { status: 'sent', http_status: 200, bot_label: 'Copy' } })
  const { marks: saved } = await (await list()).json()
  const [url, init] = webhook.mock.calls[0]
  expect(url).toBe(changed.url)
  expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: { Authorization: 'Bearer replacement', 'Content-Type': 'application/json' } })
  expect(JSON.parse(init.body)).toEqual({ draft_id: draft.id, bot_label: 'Copy', mark_ids: selected.mark_ids, marks: selected.mark_ids.map(id => `${id}@${saved.find(mark => mark.id === id).revision}`), version: spec.version })
  expect((await (await list()).json()).marks).toHaveLength(2)
  webhook.mockResolvedValueOnce(new Response('should never leak', { status: 302, headers: { Location: 'https://other.test' } }))
  const failed = await go(spec)
  expect(failed.delivery.status).toBe('failed')
  expect((await go(fresh(spec))).delivery.status).toBe('sent')
  expect(webhook).toHaveBeenCalledTimes(3)
  expect(JSON.stringify([result, failed, await history()])).not.toMatch(/replacement|should never leak|test-only-value|cursor\.sh/)
})

it('rejects stale notes at the same version, stale hook revisions, wrong IDs and invalid selections', async () => {
  const spec = await ready()
  for (const mark_ids of [[], Array.from({ length: 101 }, () => crypto.randomUUID()), [spec.mark_ids[0], spec.mark_ids[0]]]) {
    expect((await go({ ...spec, mark_ids })).status).toBe(400)
  }
  expect((await go({ ...spec, mark_ids: [crypto.randomUUID()] })).status).toBe(404)
  expect(await go({ ...spec, version: spec.version + 1 })).toMatchObject({ status: 409, code: 'stale_draft' })
  await patch(spec.mark_ids[0], { note: 'Updated' })
  expect((await (await list()).json()).version).toBe(spec.version)
  expect(await go(spec)).toMatchObject({ status: 409, code: 'stale_marks' })
  const h = (await send('/bot-hooks')).hooks[0]
  const updated = await select(h)
  await edit(h, { url: endpoint + 'new', sender_key: 'new-key' })
  expect(await go(updated)).toMatchObject({ status: 409, code: 'stale_bot' })
  expect(webhook).not.toHaveBeenCalled()
})

it('sends the same marks again within a minute when one of them changed', async () => {
  const spec = await ready()
  expect((await go(spec)).delivery.status).toBe('sent')
  expect((await go(fresh(spec))).delivery.status).toBe('sent')
  expect(webhook).toHaveBeenCalledTimes(1)
  await patch(spec.mark_ids[1], { note: 'Ten more characters' })
  const [hook] = (await send('/bot-hooks')).hooks
  expect((await go(await select(hook, spec.mark_ids))).delivery.status).toBe('sent')
  expect(webhook).toHaveBeenCalledTimes(2)
})

it('serializes a concurrent double tap, remembers aliases and replays after resolution', async () => {
  const spec = await ready()
  const other = fresh({ ...spec, mark_ids: spec.mark_ids.toReversed() })
  const [a, b] = await Promise.all([go(spec), go(other)])
  expect(a.delivery.id).toBe(b.delivery.id)
  await resolve(spec.mark_ids)
  expect((await go(spec)).delivery.status).toBe('sent')
  expect((await go(other)).delivery.id).toBe(a.delivery.id)
  expect((await history('?request_id=' + other.request_id)).deliveries[0].id).toBe(a.delivery.id)
  expect((await go({ ...spec, mark_ids: spec.mark_ids.slice(1) })).status).toBe(409)
  expect((await go(fresh(spec))).status).toBe(404)
  expect(webhook).toHaveBeenCalledTimes(1)
})

it('recovers abandoned sends and requires a confirmed resend after an uncertain outcome', async () => {
  const spec = await ready()
  webhook.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
  const { delivery } = await go(spec)
  expect(delivery.status).toBe('unknown')
  await db.pg.query("update mark_hook_deliveries set created_at=now()-interval '90 seconds'")
  expect((await go(fresh(spec))).delivery.id).toBe(delivery.id)
  expect((await go(fresh({ ...spec, resend_of: delivery.id }))).delivery.status).toBe('sent')
  await db.pg.query("update mark_hook_deliveries set status='pending',created_at=now()-interval '16 seconds' where status='sent'")
  expect((await history()).deliveries[0]).toMatchObject({ status: 'unknown', error_code: 'interrupted' })
  expect(webhook).toHaveBeenCalledTimes(2)
})

it('rate limits actual sends per account and returns retry timing', async () => {
  const spec = await ready()
  webhook.mockImplementation(async () => new Response(null, { status: 503 }))
  for (let i = 0; i < 10; i++) expect((await go(fresh(spec))).delivery.status).toBe('failed')
  const limited = await call(marksPath() + '/go', { method: 'POST', body: fresh(spec) })
  expect(limited.status).toBe(429)
  expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
  expect(webhook).toHaveBeenCalledTimes(10)
  await db.pg.query('delete from drafts where id = $1', [draft.id])
  expect((await db.pg.query('select id from mark_hook_deliveries')).rows).toEqual([])
  const next = await db.insertDraft(carol.id, { title: 'Another draft', posts: POSTS() })
  const mark = await made(body('p1', 'brave'), { id: next.id })
  const path = marksPath(next.id)
  const saved = await call(path)
  const retry = () => send(path + '/go', { method: 'POST', body: fresh({ ...spec, marks_etag: saved.headers.get('etag'), mark_ids: [mark.id] }) })
  expect((await retry()).status).toBe(429)
  expect(webhook).toHaveBeenCalledTimes(10)
  await db.pg.query("update mark_hook_limits set recent[10]=now()-interval '11 minutes'")
  expect((await retry()).status).toBe(200)
  expect(webhook).toHaveBeenCalledTimes(11)
})

it('restricts access to owner sessions on editable drafts and preserves removal when disabled', async () => {
  const spec = await ready()
  const hook = { id: spec.bot_hook_id }
  const other = { cookie: await db.cookieFor(await db.insertUser({ github_id: 55, login: 'other' })) }
  expect((await send('/bot-hooks', other)).hooks).toEqual([])
  expect((await go(spec, other)).status).toBe(404)
  expect((await history('', other)).status).toBe(404)
  expect((await remove(hook, other)).status).toBe(404)
  expect((await edit(hook, { label: 'No' }, other)).status).toBe(404)
  const token = { cookie: null, headers: { authorization: 'Bearer ' + carolToken } }
  expect((await send('/bot-hooks', token)).status).toBe(403)
  expect((await go(spec, token)).status).toBe(403)
  expect((await send('/auth/me', token)).user).not.toHaveProperty('has_bot_hooks')
  await db.pg.query('update drafts set is_published=true where id=$1', [draft.id])
  expect((await go(spec)).status).toBe(409)
  await db.pg.query('update drafts set is_published=false, locked=true where id=$1', [draft.id])
  expect((await go(spec)).status).toBe(409)
  await setFlag('all', 'off')
  expect((await go(spec)).status).toBe(403)
  expect((await configure()).status).toBe(403)
  expect((await send('/bot-hooks')).hooks).toHaveLength(1)
  expect((await send('/auth/me')).user.has_bot_hooks).toBe(true)
  expect((await remove(hook)).status).toBe(200)
  expect((await send('/auth/me')).user).not.toHaveProperty('has_bot_hooks')
  expect(webhook).not.toHaveBeenCalled()
})

it('separates stale Go requests from webhook failures in private production diagnostics', async () => {
  const spec = await ready()
  const load = async () => ({ host: 'https://analytics.test', key: 'test-only' })
  const capture = vi.fn(async () => new Response())
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('METRICS_DISABLED', '0')
  try {
    const stale = await go({ ...spec, marks_etag: 'W/' + spec.marks_etag })
    expect(stale).toMatchObject({ status: 409, code: 'stale_tag' })
    await flushMetrics()
    expect(webhook).not.toHaveBeenCalled()
    webhook.mockResolvedValueOnce(new Response('private error', { status: 401 }))
    expect((await go(fresh(spec))).delivery.status).toBe('failed')
    await flushMetrics()
    const { events } = await eventsView(eventsParams(new URLSearchParams({ source: 'prod', kind: 'operation' })))
    const rows = events.map(describeOperation)
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Go', status: 'stale_tag', http_status: 409, webhook_status: null }),
      expect.objectContaining({ name: 'Go', status: 'rejected_key', http_status: 200, webhook_status: 401 })
    ]))
    const rejected = events.find(e => e.status === 'rejected_key')
    const operation = { name: rejected.name, status: rejected.status, ...rejected.attrs }
    await reportToolCall({ operation }, 200, 5, { load, send: capture })
    const [event] = JSON.parse(capture.mock.calls[0][1].body).batch
    expect(event).toMatchObject({ event: 'operation_result', properties: { status: 'rejected_key', webhook_status: 401 } })
    const exposed = JSON.stringify([event, events])
    for (const secret of [input.url, input.sender_key, draft.id, input.label, spec.bot_hook_id, ...spec.mark_ids, 'private error', spec.marks_etag]) {
      expect(exposed).not.toContain(secret)
    }
  } finally {
    await flushMetrics()
    vi.unstubAllEnvs()
  }
})
