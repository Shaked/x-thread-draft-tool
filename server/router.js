import { HttpError, error, json } from './http.js'
import { logError } from './log-error.js'
import { adminPathOpen } from './admin/guard.js'
import { adminRoutes } from './routes/admin.js'
import { authRoutes } from './routes/auth.js'
import { authXRoutes } from './routes/auth-x.js'
import { deviceRoutes } from './routes/device.js'
import { draftRoutes } from './routes/drafts.js'
import { draftEditRoutes } from './routes/draft-edits.js'
import { revisionRoutes } from './routes/revisions.js'
import { lockRoutes } from './routes/lock.js'
import { botHookRoutes } from './routes/bot-hooks.js'
import { markRoutes } from './routes/marks.js'
import { markHistoryRoutes } from './routes/mark-history.js'
import { markKindRoutes } from './routes/mark-kinds.js'
import { writingRuleRoutes } from './routes/writing-rules.js'
import { ruleCheckRoutes } from './routes/rule-check.js'
import { shareViewRoutes } from './routes/share-views.js'
import { grantRoutes } from './routes/grants.js'
import { imageRoutes } from './routes/images.js'
import { shareRoutes } from './routes/share.js'
import { uploadLinkRoutes } from './routes/upload-links.js'
import { tokenRoutes } from './routes/tokens.js'
import { keyRoutes } from './routes/keys.js'
import { encryptionRoutes } from './routes/encryption.js'
import { threadRoutes } from './routes/threads.js'
import { openapiRoutes } from './routes/openapi.js'
import { mcpUiRoutes } from './routes/mcp-ui.js'
import { oauthRoutes } from './routes/oauth.js'
import { opsPathOpen, opsRoutes } from './routes/ops.js'
import { versionRoutes } from './version.js'
import { changelogRoutes } from './changelog.js'
import { handleMcp } from './mcp/server.js'
import { measured, noteError, setRoute } from './perf.js'
import { afterRequest } from './metrics/record.js'

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

// OAuth endpoints that never use cookies, so the Origin check does not apply to them (plan 7.5).
const NO_ORIGIN_CHECK = new Set(['/oauth/token', '/oauth/register', '/oauth/revoke'])

function health() {
  return json({ ok: true })
}

export const ROUTES = [
  ...adminRoutes,
  ...authRoutes,
  ...authXRoutes,
  ...deviceRoutes,
  ...draftRoutes,
  ...draftEditRoutes,
  ...revisionRoutes,
  ...lockRoutes,
  ...botHookRoutes,
  ...markRoutes,
  ...markHistoryRoutes,
  ...markKindRoutes,
  ...writingRuleRoutes,
  ...ruleCheckRoutes,
  ...shareViewRoutes,
  ...grantRoutes,
  ...imageRoutes,
  ...uploadLinkRoutes,
  ...shareRoutes,
  ...tokenRoutes,
  ...keyRoutes,
  ...encryptionRoutes,
  ...threadRoutes,
  ...oauthRoutes,
  ...opsRoutes,
  ...openapiRoutes,
  ...mcpUiRoutes,
  ...versionRoutes,
  ...changelogRoutes,
  // The MCP endpoint (plan 7.6) checks its own Origin and bearer token, so its 401 carries the
  // WWW-Authenticate header. selfAuth skips the generic CI-token refusal below.
  { method: 'POST', path: '/mcp', handler: ({ request }) => handleMcp(request), selfAuth: true },
  { method: 'GET', path: '/health', handler: health }
]

/** Turns `/drafts/:id` into a RegExp plus the ordered list of parameter names. */
function compile(path) {
  const names = []
  const source = path
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        names.push(segment.slice(1))
        return '([^/]+)'
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    })
    .join('/')
  return { regex: new RegExp(`^${source}$`), names }
}

const TABLE = ROUTES.map((route) => ({ ...route, ...compile(route.path) }))

/**
 * The path below `/api`. Vercel rewrites every `/api/*` request to `/api/handler?__path=...`,
 * so `__path` wins; direct `/api/...` requests fall back to the pathname.
 */
function routePath(url) {
  const fromRewrite = url.searchParams.get('__path')
  const raw = fromRewrite ?? url.pathname.replace(/^\/api(?=\/|$)/, '')
  return `/${raw.replace(/^\/+|\/+$/g, '')}`
}

/** Refuses state-changing requests whose Origin is not the app (falls back to the request's own origin). */
function checkOrigin(request) {
  const origin = request.headers.get('origin')
  if (!origin) return
  const appOrigin = (process.env.PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/$/, '')
  if (origin !== appOrigin) throw new HttpError(403, 'Cross-origin request blocked')
}

/** Dispatches one request. Always resolves to a Response. Exported as `route`, wrapped by perf.js. */
async function dispatch(request) {
  try {
    const url = new URL(request.url)
    const path = routePath(url)

    // Only cookie-authenticated writes need the Origin check. A bearer token cannot be attached
    // cross-site without a CORS preflight, and this API sends no CORS allow headers.
    const cookieless = request.method === 'POST' && NO_ORIGIN_CHECK.has(path)
    if (MUTATING.has(request.method) && request.headers.get('authorization') === null && !cookieless) {
      checkOrigin(request)
    }

    // Admin paths answer like an unknown path to everyone but the admin, whatever the method or token.
    // This runs before the 405 answer and before the CI-token 401, so neither can reveal an admin path.
    if ((path === '/admin' || path.startsWith('/admin/')) && (await adminPathOpen(request)) !== true) return error(404, 'Not found')
    // The same rule for /ops (O5, #336): only the metrics-daily workflow's token on its own path passes; any other caller gets 404.
    if ((path === '/ops' || path.startsWith('/ops/')) && (await opsPathOpen(request, path)) !== true) return error(404, 'Not found')

    const candidates = TABLE.filter((entry) => entry.regex.test(path))
    if (candidates.length === 0) return error(404, 'Not found')

    const match = candidates.find((entry) => entry.method === request.method)
    if (!match) return error(405, 'Method not allowed')
    setRoute(match.path)

    // CI identity tokens (three-part JWT) are accepted only on routes marked ci: true.
    const bearer = request.headers.get('authorization') ?? ''
    if (/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer) && !match.ci && !match.selfAuth) {
      throw new HttpError(401, 'CI tokens are not accepted on this route')
    }

    const values = path.match(match.regex).slice(1)
    const params = Object.fromEntries(match.names.map((name, i) => [name, decodeURIComponent(values[i])]))
    return await match.handler({ request, url, path, params })
  } catch (err) {
    noteError(err)
    if (err instanceof HttpError) return error(err.status, err.message, err.code)
    logError('[api] unhandled error', err)
    return error(500, 'Server error')
  }
}

export const route = measured(dispatch, afterRequest)
