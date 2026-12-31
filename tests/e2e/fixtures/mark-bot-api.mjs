import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import migrate from '../../api/helpers/global-setup.js'
import { setQueryImpl } from '../../../server/db.js'
import { upsertGithubUser } from '../../../server/github-user.js'
import { createSession } from '../../../server/session.js'
import { issuePair } from '../../../server/oauth/tokens.js'
import { route } from '../../../server/router.js'

export async function botApi(page, { weakEtag = false } = {}) {
  const origin = 'https://app.test'
  const mcp = origin + '/api/mcp'
  process.env.DRAFT_MASTER_KEY_1 = Buffer.alloc(32, 7).toString('base64')
  process.env.SESSION_SECRET = 'test-session-secret-0123456789-abcdefghijklmnop'
  process.env.PUBLIC_APP_URL = origin
  const cache = {}
  await migrate({ provide: (key, path) => { cache[key] = path } })
  const pg = new PGlite({ loadDataDir: new Blob([await readFile(cache.pgliteSnapshot)]) })
  setQueryImpl(async (text, params = []) => {
    const result = await pg.query(text, params)
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
  })
  const user = await upsertGithubUser({ id: 3, login: 'writer', name: 'Writer', avatar_url: null })
  const cookie = 'xt_session=' + await createSession(user)
  for (const name of ['marks', 'mark_hooks', 'mark_brush', 'mark_media']) {
    await pg.query("insert into feature_flags (name, audience, value) values ($1, 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'", [name])
  }
  await pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_routine', 'registered', 'Routine')")
  const { rows } = await pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_routine', 'drafts', $2) returning id", [user.id, mcp])
  const token = (await issuePair(rows[0].id)).access_token
  const headers = { cookie, origin, 'content-type': 'application/json' }
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url, payload: JSON.parse(init.body) })
    return new Response(null, { status: 200 })
  }
  await page.route('**/api/**', async intercepted => {
    const req = intercepted.request()
    const { pathname, search } = new URL(req.url())
    const response = await route(new Request(origin + pathname + search, {
      method: req.method(), headers: { ...req.headers(), cookie, origin }, body: req.postData() ?? undefined
    }))
    const headers = Object.fromEntries(response.headers)
    if (weakEtag && pathname.endsWith('/marks') && headers.etag) headers.etag = 'W/' + headers.etag
    await intercepted.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
  })
  const send = async (method, path, data) => {
    const response = await route(new Request(origin + '/api' + path, { method, headers, body: JSON.stringify(data) }))
    if (!response.ok) throw Error(path + ': ' + await response.text())
    return response.json()
  }
  return {
    calls,
    post: (path, data) => send('POST', path, data),
    patch: (path, data) => send('PATCH', path, data),
    async tool(name, args) {
      const response = await route(new Request(mcp, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: 'Bearer ' + token },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
      }))
      const { result } = await response.json()
      if (result.isError) throw Error(result.content[0].text)
      return result.structuredContent
    },
    async close() {
      globalThis.fetch = original
      await page.unrouteAll({ behavior: 'wait' })
      await pg.close()
    }
  }
}
