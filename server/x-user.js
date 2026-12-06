// Sign in with X (#830): the X OAuth 2.0 endpoints and the profile read. The X access token is used once and never stored.
import { hashEmail } from './account-link.js'
import { HttpError } from './http.js'

export const X_AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize'
export const X_TOKEN_URL = 'https://api.x.com/2/oauth2/token'
export const X_ME_URL = 'https://api.x.com/2/users/me?user.fields=confirmed_email,profile_image_url'
// GET /2/users/me needs tweet.read and users.read; users.email lets it return confirmed_email. Nothing else is asked.
export const X_SCOPES = 'tweet.read users.read users.email'

/** True only when both X keys are set. Without them the X routes answer 404 and the sign-in page shows no X button. */
export function xConfigured(env = process.env) {
  return Boolean(env.X_CLIENT_ID) && Boolean(env.X_CLIENT_SECRET)
}

/** Exchanges the code for an access token (confidential client: HTTP Basic with the client id and secret). */
export async function exchangeXCode(code, verifier, redirectUri) {
  const basic = Buffer.from(`${encodeURIComponent(process.env.X_CLIENT_ID)}:${encodeURIComponent(process.env.X_CLIENT_SECRET)}`).toString('base64')
  const response = await fetch(X_TOKEN_URL, {
    method: 'POST',
    headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      client_id: process.env.X_CLIENT_ID
    })
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || typeof data.access_token !== 'string' || data.access_token === '') throw new HttpError(502, 'X sign-in failed')
  return data.access_token
}

/**
 * Reads the X profile: `{ id, username, name, avatar_url, emailHash }`. `emailHash` is the hash of `confirmed_email`, or
 * null when X returns none (no `users.email` grant, or no confirmed address). The address itself is never kept.
 */
export async function fetchXUser(accessToken) {
  const response = await fetch(X_ME_URL, { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' } })
  const body = await response.json().catch(() => null)
  const data = body?.data
  if (!response.ok || typeof data?.id !== 'string' || !/^[0-9]{1,20}$/.test(data.id) || typeof data.username !== 'string' || data.username === '') {
    throw new HttpError(502, 'X sign-in failed')
  }
  return {
    id: data.id,
    username: data.username,
    name: typeof data.name === 'string' ? data.name : null,
    avatar_url: typeof data.profile_image_url === 'string' ? data.profile_image_url : null,
    emailHash: hashEmail(data.confirmed_email)
  }
}
