// The app for the rule loop evaluation: the real router and the real MCP endpoint over HTTP on this machine, on an in-process
// Postgres (PGlite) with every migration. Each case gets its own user and token, and every tool call a model makes is kept by token.
import { createServer } from 'node:http'
import { PGlite } from '@electric-sql/pglite'
import { applyMigrations } from '../../../scripts/migrate.mjs'

const APP_URL = 'https://app.test'
const MCP = `${APP_URL}/api/mcp`

/** Starts the app. `{ url, addUser(), callsOf(token), close() }`; `addUser` gives `{ token, call(name, args) }`, whose calls are not kept. */
export async function startApp() {
  Object.assign(process.env, { SESSION_SECRET: 'eval-session-secret-0123456789-abcdefghijklmnop', PUBLIC_APP_URL: APP_URL, GITHUB_CLIENT_ID: 'eval', GITHUB_CLIENT_SECRET: 'eval' })
  const [{ setQueryImpl }, { route }, { issuePair }] = await Promise.all([import('../../../server/db.js'), import('../../../server/router.js'), import('../../../server/oauth/tokens.js')])
  const pg = new PGlite()
  await applyMigrations((text, params) => (params ? pg.query(text, params) : pg.exec(text).then((all) => ({ rows: all.at(-1)?.rows ?? [] }))))
  setQueryImpl(async (text, params = []) => {
    const result = await pg.query(text, params)
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length }
  })
  await pg.query("insert into feature_flags (name, audience, value) values ('writing_rules', 'all', 'on') on conflict (name) do update set audience = 'all', value = 'on'")
  await pg.query("insert into oauth_clients (client_id, kind, client_name) values ('xtc_eval', 'registered', 'Eval') on conflict do nothing")

  const calls = new Map()
  const send = async (token, body, kept) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }
    const res = await route(new Request(MCP, { method: 'POST', headers, body: JSON.stringify(body) }))
    const text = await res.text()
    if (kept && body.method === 'tools/call') {
      const result = JSON.parse(text).result
      calls.get(token).push({ name: body.params.name, args: body.params.arguments ?? {}, isError: result?.isError === true, body: result?.structuredContent, say: result?.content?.at(-1)?.text ?? '' })
    }
    return { status: res.status, type: res.headers.get('content-type') ?? 'application/json', text }
  }

  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '')
    // Only the POST of a known token: the endpoint keeps no stream open and no session.
    if (req.method !== 'POST' || !calls.has(token)) return res.writeHead(405).end()
    const answer = await send(token, JSON.parse(Buffer.concat(chunks).toString('utf8')), true)
    res.writeHead(answer.status, { 'content-type': answer.type }).end(answer.text)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

  let users = 0
  return {
    url: `http://127.0.0.1:${server.address().port}/api/mcp`,
    async addUser() {
      users += 1
      const { rows: [user] } = await pg.query('insert into users (github_id, login, name, avatar_url) values ($1, $2, $2, $3) returning id', [9000 + users, `eval${users}`, 'https://avatars.test/eval.png'])
      const { rows: [grant] } = await pg.query("insert into oauth_grants (user_id, client_id, scope, resource) values ($1, 'xtc_eval', 'drafts', $2) returning id", [user.id, MCP])
      const token = (await issuePair(grant.id)).access_token
      calls.set(token, [])
      const call = async (name, args = {}) => {
        const { text } = await send(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, false)
        const { result } = JSON.parse(text)
        if (!result || result.isError) throw new Error(`${name} failed in the set-up: ${text.slice(0, 300)}`)
        return result.structuredContent
      }
      return { token, call }
    },
    callsOf: (token) => calls.get(token),
    close: () => new Promise((resolve) => server.close(resolve))
  }
}
