// Run by tests/api/database-tls.test.js as its own process, because Node reads the trusted certificates (NODE_EXTRA_CA_CERTS) only at
// the start. It is the app as deployed: the real router and the real pool from DATABASE_URL. It signs a user in, saves a draft and
// reads it back, and prints the result as the last line.
import { route } from '../../../server/router.js'
import { upsertGithubUser } from '../../../server/github-user.js'
import { createSession } from '../../../server/session.js'

const call = async (path, cookie, body) => {
  const headers = { cookie: `xt_session=${cookie}`, origin: process.env.PUBLIC_APP_URL, 'content-type': 'application/json' }
  const response = await route(new Request(`${process.env.PUBLIC_APP_URL}${path}`, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) }))
  return { status: response.status, body: await response.json() }
}

let result
try {
  const user = await upsertGithubUser({ id: 7001, login: 'tls-user' })
  const cookie = await createSession({ id: user.id, github_id: 7001, login: 'tls-user' })
  const saved = await call('/api/drafts', cookie, { title: 'Saved over TLS', posts: [{ id: 'p1', text: 'hello', images: [], embeddedTweet: null }] })
  const read = await call(`/api/drafts/${saved.body.draft?.id}`, cookie)
  result = { saved: saved.status, read: read.status, title: read.body.draft?.title, text: read.body.draft?.posts?.[0]?.text }
} catch (error) {
  result = { error: error.code ?? error.message }
}
process.stdout.write(`\n${JSON.stringify(result)}\n`, () => process.exit(0))
