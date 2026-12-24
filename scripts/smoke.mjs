#!/usr/bin/env node
import { createHash, randomBytes } from 'node:crypto'
import { buildUiManifest } from '../server/mcp/ui/index.js'
import { isBlobOrigin } from '../server/mcp/ui/origin.js'
// Smoke test against a running deployment or the local dev server. Node 20 only, no dependencies.
//
//   XT_BASE_URL=http://127.0.0.1:8787 XT_TOKEN=xt_... node scripts/smoke.mjs
//   XT_BASE_URL=https://x-thread-draft-tool-preview.vercel.app node scripts/smoke.mjs
//
// XT_TOKEN is optional: omit it when a proxy injects the Authorization header.
// XT_SMOKE_PUBLIC=1 runs only the steps that need no account (for deployments whose database has
// no smoke-test user, such as per-branch previews); the account steps are reported as SKIP.
// VERCEL_AUTOMATION_BYPASS_SECRET is optional (sent as x-vercel-protection-bypass).
// Creates drafts titled "[smoke] <timestamp>" in the token owner's account and deletes them.
// Prints PASS/FAIL per step, exits 1 on any failure, and never prints the token.

const base = (process.env.XT_BASE_URL || '').replace(/\/$/, '')
if (!base) {
  console.error('FAIL setup: XT_BASE_URL is required')
  process.exit(1)
}
const token = process.env.XT_TOKEN || ''
const publicOnly = process.env.XT_SMOKE_PUBLIC === '1'
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET || ''

// Routes that never take a token (the server refuses a CI JWT on any route not marked ci: true).
const PUBLIC_PATHS = new Set([
  '/api/health',
  '/api/version',
  '/llms.txt',
  '/api/openapi.json',
  '/api/mcp/ui-manifest',
  '/.well-known/oauth-protected-resource/api/mcp',
  '/.well-known/oauth-authorization-server'
])
const isPublicPath = (path) => PUBLIC_PATHS.has(path) || path.startsWith('/api/share/')

function headers(extra = {}, path = '') {
  const out = { ...extra }
  if (token && !isPublicPath(path)) out.authorization = `Bearer ${token}`
  if (bypass) out['x-vercel-protection-bypass'] = bypass
  return out
}

// Replace the secret in any text before it reaches the console.
function redact(text) {
  let out = String(text)
  if (token) out = out.split(token).join('[token]')
  if (bypass) out = out.split(bypass).join('[secret]')
  return out
}

// The last request of the current step: its client time and the server's Server-Timing header (plan P1).
let last = null

async function call(method, path, { body, expect = [200], accept, raw = false } = {}) {
  const init = { method, headers: headers(accept ? { accept } : {}, path) }
  if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.headers['content-type'] = 'application/json'
  }
  const started = performance.now()
  const response = await fetch(`${base}${path}`, init)
  const text = await response.text()
  last = { ms: performance.now() - started, server: response.headers.get('server-timing') }
  if (!expect.includes(response.status)) {
    throw new Error(`${method} ${path} returned ${response.status}: ${redact(text).slice(0, 200)}`)
  }
  if (raw) return { status: response.status, text, type: response.headers.get('content-type') || '' }
  return text ? JSON.parse(text) : {}
}

// One TIME line per step. Printed only; a missing value shows as none and never fails the run.
function timing(name) {
  const ms = last ? Math.round(last.ms) : 'none'
  console.log(`TIME ${name} client_ms=${ms} server=${last?.server ?? 'none'}`)
}

const results = []
async function step(name, fn) {
  last = null
  try {
    const value = await fn()
    console.log(`PASS ${name}`)
    results.push(true)
    timing(name)
    return value
  } catch (error) {
    console.log(`FAIL ${name}: ${redact(error.message)}`)
    results.push(false)
    timing(name)
    return undefined
  }
}

const stamp = new Date().toISOString()
const created = []

await step('health', async () => {
  const data = await call('GET', '/api/health')
  if (data.ok !== true) throw new Error('ok is not true')
})

await step('version', async () => {
  const data = await call('GET', '/api/version')
  // An unbuilt local server (CI runs dev:api without a build) returns null for these: a string or null is fine.
  for (const key of ['commit', 'commit_short', 'deployed_at', 'environment', 'schema']) {
    if (!(key in data)) throw new Error(`no ${key} in /api/version`)
    if (data[key] !== null && typeof data[key] !== 'string') throw new Error(`${key} is not a string or null`)
  }
  if (process.env.DEPLOY_ENV === 'Production') {
    if (!data.commit) throw new Error('commit is empty')
    if (!data.commit_short) throw new Error('commit_short is empty')
    if (!data.schema) throw new Error('schema is empty')
    if (!data.deployed_at || !/Z$/.test(data.deployed_at) || Number.isNaN(Date.parse(data.deployed_at))) throw new Error('deployed_at is not a UTC ISO time')
  }
})

await step('llms.txt', async () => {
  const res = await call('GET', '/llms.txt', { raw: true })
  if (!res.text.includes('X Thread Draft Tool')) throw new Error('llms.txt does not describe the app')
})

await step('openapi', async () => {
  const doc = await call('GET', '/api/openapi.json')
  if (typeof doc.openapi !== 'string') throw new Error('no openapi version in document')
})

// The MCP views (plan T2): the deployed manifest of view hashes must equal the views in this checkout.
await step('mcp ui manifest matches this commit', async () => {
  const deployed = await call('GET', '/api/mcp/ui-manifest')
  if (!Array.isArray(deployed.views) || deployed.views.length === 0) throw new Error('no views in the manifest')
  // The image origin is the only value an environment adds (T10 part 3, #238). It must be a Blob store origin, or null.
  if (deployed.imageOrigin !== null && !isBlobOrigin(deployed.imageOrigin)) throw new Error('manifest image origin is not a Blob store origin')
  // Rebuild the views from this checkout with the origin the deployment reports: every other byte must match.
  const local = buildUiManifest(deployed.imageOrigin)
  if (JSON.stringify(deployed) !== JSON.stringify(local)) {
    throw new Error(`deployed views ${deployed.views.map((v) => v.uri).join(', ')} do not match this commit`)
  }
})

// MCP connector, public (no account): the endpoint refuses a request without a token, and its
// metadata names the resource and the authorization server (plan M9).
const publicRequest = async (path, init = {}) => {
  const started = performance.now()
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}), ...(init.headers || {}) }
  })
  last = { ms: performance.now() - started, server: res.headers.get('server-timing') }
  return res
}

await step('mcp refuses a request without a token (401 with metadata link)', async () => {
  const res = await publicRequest('/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}'
  })
  if (res.status !== 401) throw new Error(`status is ${res.status}, expected 401`)
  const challenge = res.headers.get('www-authenticate') || ''
  if (!challenge.includes('/.well-known/oauth-protected-resource/api/mcp')) {
    throw new Error('www-authenticate does not name the metadata URL')
  }
})

await step('mcp metadata: resource ends with /api/mcp', async () => {
  const doc = await call('GET', '/.well-known/oauth-protected-resource/api/mcp')
  if (typeof doc.resource !== 'string' || !doc.resource.endsWith('/api/mcp')) {
    throw new Error('resource does not end with /api/mcp')
  }
})

await step('mcp authorization server: S256 and a registration endpoint', async () => {
  const doc = await call('GET', '/.well-known/oauth-authorization-server')
  if (!Array.isArray(doc.code_challenge_methods_supported) || !doc.code_challenge_methods_supported.includes('S256')) {
    throw new Error('S256 is not listed')
  }
  if (typeof doc.registration_endpoint !== 'string') throw new Error('no registration_endpoint')
})

// A bogus hand-made token is refused with the generic message (needs no account). Task 7.9.
await step('bogus xt_ token is refused (401, invalid or expired)', async () => {
  const res = await publicRequest('/api/auth/me', { headers: { authorization: `Bearer xt_${'b'.repeat(43)}` } })
  if (res.status !== 401) throw new Error(`status is ${res.status}, expected 401`)
  const { error } = await res.json()
  if (error !== 'Invalid or expired API token') throw new Error(`unexpected message: ${String(error).slice(0, 120)}`)
})

// Admin paths answer like an unknown path (plan A2). The smoke identity is not an admin, so every
// answer is the same 404 as an unknown route, with or without its token, and with or without the web admin header
// `x-xt-admin: 1` (#283). No admin credential is used.
await step('admin paths answer like an unknown path (404)', async () => {
  const paths = [
    ['GET', '/api/admin/status'],
    ['GET', '/api/admin/users'],
    ['POST', '/api/admin/users/00000000-0000-4000-8000-000000000000/delete'],
    ['GET', '/api/zz-no-such-route']
  ]
  const variants = [['no token', {}], ['no token, admin header', { 'x-xt-admin': '1' }]]
  if (token) variants.push(['smoke token', { authorization: `Bearer ${token}` }], ['smoke token, admin header', { authorization: `Bearer ${token}`, 'x-xt-admin': '1' }])
  for (const [name, auth] of variants) {
    for (const [method, path] of paths) {
      const init = { method, headers: { ...auth, ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}) } }
      const response = await fetch(`${base}${path}`, init)
      const body = JSON.parse(await response.text())
      if (response.status !== 404 || body.error !== 'Not found') {
        throw new Error(`${name}: ${method} ${path} returned ${response.status}`)
      }
    }
  }
})

// Approval page (plan T7). Signed out, the authorize address shows the sign-in page: a read-only link
// with a Copy link field, under the policy from server/oauth/consent.js signInHeaders. No cookie, no redirect.
await step('changelog is a 404 when signed out', async () => {
  const response = await fetch(`${base}/api/changelog`, { headers: bypass ? { 'x-vercel-protection-bypass': bypass } : {} })
  const body = JSON.parse(await response.text())
  if (response.status !== 404 || body.error !== 'Not found') throw new Error(`changelog returned ${response.status}`)
})

await step('approval page: signed-out sign-in page, copy-link field and strict headers', async () => {
  const reg = await publicRequest('/api/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Smoke check', redirect_uris: ['http://localhost:4000/cb'] })
  })
  if (reg.status !== 201) throw new Error(`register returned ${reg.status}, expected 201`)
  const { client_id: clientId } = await reg.json()

  const verifier = randomBytes(32).toString('base64url')
  const query = new URLSearchParams([
    ['response_type', 'code'],
    ['client_id', clientId],
    ['redirect_uri', 'http://localhost:4000/cb'],
    ['code_challenge', createHash('sha256').update(verifier).digest('base64url')],
    ['code_challenge_method', 'S256'],
    ['state', randomBytes(16).toString('base64url')]
  ]).toString()

  const res = await publicRequest(`/api/oauth/authorize?${query}`, { redirect: 'manual' })
  const html = await res.text()
  if (res.status !== 200) throw new Error(`authorize returned ${res.status}, expected 200`)
  if (!html.includes('Sign in to continue')) throw new Error('no "Sign in to continue" heading')
  // The server escapes & as &#38; in the attribute, so decode the numeric entities before comparing.
  const field = html.match(/<input id="share-link"[^>]*value="([^"]*)"/)
  const link = (field?.[1] ?? '').replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
  if (!link.endsWith(`/api/oauth/authorize?${query}`)) throw new Error('the share-link field does not hold this authorize query')

  // The one inline script must be the one that script-src allows by its hash.
  // Tags are found on a lower-cased copy with indexOf, not with a tag regexp (so <SCRIPT> is also seen).
  const lower = html.toLowerCase()
  const open = lower.indexOf('<script>')
  const close = open === -1 ? -1 : lower.indexOf('</script>', open)
  const script = open === -1 || close === -1 ? '' : html.slice(open + '<script>'.length, close)
  const hash = `'sha256-${createHash('sha256').update(script).digest('base64')}'`
  const csp = res.headers.get('content-security-policy') || ''
  const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src ')) || ''
  if (!scriptSrc.includes(hash)) throw new Error('script-src does not allow the inline script by hash')
  if (scriptSrc.includes("'unsafe-inline'")) throw new Error("script-src allows 'unsafe-inline'")
  if (!csp.includes("frame-ancestors 'none'")) throw new Error("content-security-policy has no frame-ancestors 'none'")
  if (res.headers.get('x-frame-options') !== 'DENY') throw new Error('x-frame-options is not DENY')
  if (res.headers.get('x-content-type-options') !== 'nosniff') throw new Error('x-content-type-options is not nosniff')
  if (!(res.headers.get('cache-control') || '').includes('no-store')) throw new Error('cache-control has no no-store')
})

const accountStep = publicOnly ? async (name) => console.log(`SKIP ${name}: XT_SMOKE_PUBLIC=1`) : step

await accountStep('me (token)', async () => {
  const data = await call('GET', '/api/auth/me')
  if (!data.user) throw new Error('not signed in: check the token')
  // XT_EXPECT_AUTH: 'ci-oidc' for a CI identity token (the deployed smoke run). Unset: a hand-made
  // xt_ token ('token') or an access token from the device flow or the connector ('oauth').
  const expected = process.env.XT_EXPECT_AUTH ? [process.env.XT_EXPECT_AUTH] : ['token', 'oauth']
  if (!expected.includes(data.auth)) throw new Error(`auth is ${data.auth}, expected ${expected.join(' or ')}`)
})

await step('split text', async () => {
  const text = Array.from({ length: 40 }, (_, i) => `Sentence ${i} about smoke testing the API.`).join(' ')
  const data = await call('POST', '/api/threads/split', { body: { text, max_chars: 280 } })
  if (!Array.isArray(data.posts) || data.posts.length < 2) throw new Error('expected several posts')
})

const draft = await accountStep('create draft', async () => {
  const data = await call('POST', '/api/drafts', {
    body: {
      title: `[smoke] ${stamp}`,
      posts: [{ id: 'smoke-1', text: 'First smoke post', images: [], embeddedTweet: null }]
    },
    expect: [201]
  })
  created.push(data.draft.id)
  return data.draft
})

if (draft) {
  try {
    await step('patch posts', async () => {
      const data = await call('PATCH', `/api/drafts/${draft.id}`, {
        body: { posts: [{ id: 'smoke-1', text: 'Edited smoke post', images: [] }, { id: 'smoke-2', text: 'Second post', images: [] }] }
      })
      if (data.draft.posts.length !== 2) throw new Error('posts were not saved')
    })

    await step('get draft', async () => {
      const data = await call('GET', `/api/drafts/${draft.id}`)
      if (data.draft.posts[0].text !== 'Edited smoke post') throw new Error('edit not visible')
    })

    // The loop of a rule check on the deployed app, with nothing stood in (docs/operations/closed-loop.md): its key, the real Jev, its
    // storage. One request to Jev, about the two smoke posts, and a second only when the first got no answer (nothing is stored then).
    // XT_EXPECT_JUDGE=1 (production) makes a check that cannot run a failure. With the flag or the key off it is printed as a skip, not as a pass.
    const ruleCheck = await call('GET', `/api/drafts/${draft.id}/rule-check`, { expect: [200, 403], raw: true })
      .then((read) => ({ ...read, check: JSON.parse(read.text) })).catch((error) => ({ status: 0, check: {}, error }))
    const { check } = ruleCheck
    const ruleOff = ruleCheck.status === 403 ? 'writing rules are off for this account' : ruleCheck.status === 200 && !check.judge_on && 'this server has no key for Jev'
    const ask = () => call('POST', `/api/drafts/${draft.id}/rule-check/judge`, { body: { version: check.version }, expect: [200, 429, 502], raw: true })
    const asked = ruleOff || ruleCheck.error ? {} : await ask().then((first) => first.status === 502 ? ask() : first).catch((error) => ({ error }))
    // The day's limit of calls is no fault of this deployment. A skip is printed as a skip, never as a pass.
    if (ruleOff && process.env.XT_EXPECT_JUDGE !== '1') console.log(`SKIP rule check: ${ruleOff}`)
    else if (asked.status === 429) console.log('SKIP rule check: the limit of judge calls for today is reached')
    else await step('rule check: Jev judges the smoke draft, and its answers are stored', async () => {
      if (ruleOff || ruleCheck.error) throw ruleCheck.error ?? new Error(ruleOff)
      const answersOf = ({ questions }) => questions.map(({ rule_id: id, answers }) => {
        const jev = answers.find((one) => one.judge === 'jev')
        if (jev?.status !== 'current' || !['pass', 'fail', 'unsure', 'not_applicable'].includes(jev.result)) throw new Error(`${id} has no current answer of Jev`)
        return `${id}=${jev.result}`
      }).join(' ')
      if (asked.error) throw asked.error
      if (asked.status !== 200) throw new Error('Jev did not answer, twice')
      const judged = JSON.parse(asked.text)
      if (judged.questions.length === 0) throw new Error('the check has no question for Jev')
      const stored = answersOf(await call('GET', `/api/drafts/${draft.id}/rule-check`))
      if (stored !== answersOf(judged)) throw new Error('a second read gives other answers than Jev gave')
      return console.log(`JEV ${stored}`)
    })

    await step('signed-out read and export of a draft are refused (401)', async () => {
      for (const path of [`/api/drafts/${draft.id}`, `/api/drafts/${draft.id}/export?format=text`]) {
        const res = await publicRequest(path)
        if (res.status !== 401) throw new Error(`${path} returned ${res.status} without a token, expected 401`)
      }
    })

    const copy = await step('duplicate', async () => {
      const data = await call('POST', `/api/drafts/${draft.id}/duplicate`, { expect: [201] })
      created.push(data.draft.id)
      return data.draft
    })

    await step('export text', async () => {
      const res = await call('GET', `/api/drafts/${draft.id}/export?format=text`, { raw: true })
      if (!res.text.includes('Edited smoke post')) throw new Error('export is missing the post text')
    })

    const share = await step('create share token', async () => {
      return (await call('POST', `/api/drafts/${draft.id}/share-tokens`, { expect: [201] })).token
    })

    if (share) {
      await step('share link works once (200)', async () => {
        const res = await call('GET', `/api/share/${share}.md`, { raw: true })
        if (!res.text.includes('Edited smoke post')) throw new Error('shared markdown is missing the post')
      })
      await step('share link is then expired (410)', async () => {
        await call('GET', `/api/share/${share}.md`, { expect: [410], raw: true })
      })
    }

    // Lifetimes (T2). No sleep: the server's expires_at shows when each link stops. The short link
    // is checked by its gap to the default link (which holds whatever the clock skew) and by the clock
    // (which tolerates up to 60 s of skew between this runner and the server).
    await step('share links: 60 s link works now, default is about an hour, a revoked link is 410', async () => {
      const short = await call('POST', `/api/drafts/${draft.id}/share-tokens`, {
        body: { expires_in: 60, one_time: false },
        expect: [201]
      })
      const hour = await call('POST', `/api/drafts/${draft.id}/share-tokens`, { expect: [201] })
      const secondsLeft = (iso) => (Date.parse(iso) - Date.now()) / 1000
      if (!(secondsLeft(short.expires_at) > 0 && secondsLeft(short.expires_at) < 120)) {
        throw new Error(`expires_in 60 gave expires_at ${short.expires_at}`)
      }
      if (!(secondsLeft(hour.expires_at) > 3500 && secondsLeft(hour.expires_at) < 3700)) {
        throw new Error(`default gave expires_at ${hour.expires_at}`)
      }
      const gap = (Date.parse(hour.expires_at) - Date.parse(short.expires_at)) / 1000
      if (!(gap > 3500 && gap < 3700)) throw new Error(`the two links differ by ${gap} s, expected about 3540`)
      if (hour.one_time !== true || short.one_time !== false) throw new Error('one_time does not match the request')

      const read = await call('GET', `/api/share/${short.token}.md`, { expect: [200], raw: true })
      if (!read.text.includes('Edited smoke post')) throw new Error('the reusable link did not return the draft')
      await call('DELETE', `/api/drafts/${draft.id}/share-tokens/${hour.token}`, { expect: [204] })
      await call('GET', `/api/share/${hour.token}.md`, { expect: [410], raw: true })
    })

    // Timing and encoding of a list read (plan P1). Not a pass or fail step: it never fails the run.
    if (token) {
      try {
        const started = performance.now()
        const res = await fetch(`${base}/api/drafts?published=false&limit=10`, {
          headers: headers({ 'accept-encoding': 'gzip, br' }, '/api/drafts')
        })
        await res.arrayBuffer()
        last = { ms: performance.now() - started, server: res.headers.get('server-timing') }
        console.log(`ENCODING ${res.headers.get('content-encoding') ?? 'none'}`)
        timing('list drafts')
      } catch (err) {
        // A network or decoding error here must not fail the smoke run: the probe is informational.
        console.log(`TIME list drafts unavailable (${err?.name ?? 'error'})`)
      }
    }

    if (copy) await step('copy is a separate draft', async () => {
      if (copy.id === draft.id) throw new Error('duplicate returned the same id')
    })
  } finally {
    for (const id of created) {
      await step(`delete ${id.slice(0, 8)}`, async () => {
        await call('DELETE', `/api/drafts/${id}`)
      })
    }
  }
}

const failed = results.filter((ok) => !ok).length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
