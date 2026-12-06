import { query } from './db.js'
import { HttpError } from './http.js'
import { hashEmail } from './account-link.js'

const UPSERT_USER = `
  insert into users (github_id, login, name, avatar_url)
  values ($1, $2, $3, $4)
  on conflict (github_id) do update set
    login = excluded.login,
    name = excluded.name,
    avatar_url = excluded.avatar_url,
    updated_at = now()
  returning *`

/** Reads the signed-in GitHub profile. The access token is used once and not stored. */
export async function fetchGithubUser(accessToken) {
  const response = await fetch('https://api.github.com/user', {
    headers: {
      authorization: `Bearer ${accessToken}`,
      'user-agent': 'x-thread-draft-tool',
      accept: 'application/vnd.github+json'
    }
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.id || !data?.login) throw new HttpError(502, 'GitHub sign-in failed')
  return data
}

/** Creates or refreshes the user row for a GitHub account. Shared by web and device sign-in. */
export async function upsertGithubUser(github) {
  const { rows } = await query(UPSERT_USER, [
    github.id,
    github.login,
    github.name ?? null,
    github.avatar_url ?? null
  ])
  return rows[0]
}

/**
 * The verified primary email of the signed-in GitHub account, as a hash (scope `user:email`, #830).
 * `{ known: true, hash }`: hash of the primary email when GitHub marks it verified, else null.
 * `{ known: false }`: the call failed; the stored hash is kept and nothing is linked. The address itself is never kept.
 */
export async function fetchGithubEmailHash(accessToken) {
  try {
    const response = await fetch('https://api.github.com/user/emails', {
      headers: {
        authorization: `Bearer ${accessToken}`,
        'user-agent': 'x-thread-draft-tool',
        accept: 'application/vnd.github+json'
      }
    })
    if (!response.ok) return { known: false }
    const list = await response.json().catch(() => null)
    if (!Array.isArray(list)) return { known: false }
    const primary = list.find((entry) => entry?.primary === true)
    return { known: true, hash: primary?.verified === true ? hashEmail(primary.email) : null }
  } catch {
    return { known: false }
  }
}
