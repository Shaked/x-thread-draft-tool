// Sign in with X (#830): GET /api/auth/x/login and GET /api/auth/x/callback, OAuth 2.0 authorization code with PKCE (S256).
// Without X_CLIENT_ID and X_CLIENT_SECRET both routes answer 404. The host, return_to and pop-up rules are the GitHub flow's.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { signInWithX } from '../account-link.js'
import { HttpError, cookie, json, parseCookies } from '../http.js'
import { X_AUTHORIZE_URL, X_SCOPES, exchangeXCode, fetchXUser, xConfigured } from '../x-user.js'
import { appOrigin, finishSignIn, redirect, signInFailed, startCookies } from './auth.js'

const X_STATE_COOKIE = 'xt_x_state'
const X_VERIFIER_COOKIE = 'xt_x_pkce'

function xCallbackUrl() {
  return `${appOrigin()}/api/auth/x/callback`
}

function requireX() {
  if (!xConfigured()) throw new HttpError(404, 'Not found')
}

function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a === '' || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

/** GET /api/auth/x/login: state and PKCE verifier in two one-time cookies (10 minutes, HttpOnly, Secure), then X. */
async function xLogin({ request, url }) {
  requireX()
  const host = request.headers.get('x-forwarded-host') ?? url.host
  if (host !== new URL(appOrigin()).host) {
    return redirect(`${appOrigin()}/api/auth/x/login${url.searchParams.get('popup') === '1' ? '?popup=1' : ''}`)
  }
  const state = randomBytes(24).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.X_CLIENT_ID,
    redirect_uri: xCallbackUrl(),
    scope: X_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  })
  const cookies = [cookie(X_STATE_COOKIE, state, { maxAge: 600 }), cookie(X_VERIFIER_COOKIE, verifier, { maxAge: 600 }), ...startCookies(url)]
  return redirect(`${X_AUTHORIZE_URL}?${params}`, cookies)
}

/** GET /api/auth/x/callback: checks state, exchanges the code with the verifier, reads the profile once, signs in or links. */
async function xCallback({ request, url }) {
  requireX()
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  const cookies = parseCookies(request)
  const verifier = cookies[X_VERIFIER_COOKIE]
  if (url.searchParams.get('error') || !code || !state || !verifier || !sameSecret(state, cookies[X_STATE_COOKIE])) {
    return signInFailed([X_STATE_COOKIE, X_VERIFIER_COOKIE])
  }
  const accessToken = await exchangeXCode(code, verifier, xCallbackUrl())
  const x = await fetchXUser(accessToken)
  const { user, linked } = await signInWithX(x, x.emailHash)
  return finishSignIn(request, user, linked, [X_STATE_COOKIE, X_VERIFIER_COOKIE])
}

/** GET /api/auth/providers: which sign-in buttons the page shows. X only when both X keys are set. */
async function providers() {
  return json({ github: true, x: xConfigured() })
}

export const authXRoutes = [
  { method: 'GET', path: '/auth/x/login', handler: xLogin },
  { method: 'GET', path: '/auth/x/callback', handler: xCallback },
  { method: 'GET', path: '/auth/providers', handler: providers }
]
