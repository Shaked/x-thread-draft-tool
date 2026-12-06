// Sign-in with a provider, and linking an X account and a GitHub account by a verified email (#830).
// The rules (issue #830, owner decision 2026-12-06):
//   1. The provider id matches an account: sign in to it.
//   2. Else, with a verified email whose hash is held by exactly one account in total (either hash column), and that account
//      has only the other provider, is not suspended and is not an admin or the CI identity: set the new provider id on it.
//   3. Else create a separate account. Two existing accounts are never merged.
//   Before all three: a verified email whose hash is held by any suspended account refuses the sign-in (owner decision
//   2026-12-06): no session, no new account, no link, no audit row. A suspension cannot be dodged through the other provider.
//   Exempt (owner decision 2026-12-06, #842): a provider id that already belongs to an admin or the CI identity signs in to that
//   account as rule 1; it never links. The refusal reads the holders under their row locks (`lockAccounts`), so a suspension
//   that commits during the sign-in is either seen or waits until the sign-in ends.
// Every step runs in one transaction that first takes a lock on the email hash (so no other sign-in can set or link that
// hash meanwhile), then locks the candidate rows; the link itself is a conditional update, so two sign-ins at once cannot both link. Emails are never stored, logged, returned or audited: only `hashEmail` sees the address.
import { createHash } from 'node:crypto'
import { transaction } from './db.js'
import { recordAdminAction } from './admin/audit.js'
import { isProtectedGithubId, protectedGithubIds } from './admin/identity.js'

/** The answer for a refused sign-in: no user. The route then shows the suspended notice and sets no session. */
const REFUSED = Object.freeze({ user: null, linked: null })

/** SHA-256 (hex) of the trimmed, lowercased address, or null when there is no usable address. */
export function hashEmail(email) {
  if (typeof email !== 'string') return null
  const normal = email.trim().toLowerCase()
  if (normal === '' || !normal.includes('@')) return null
  return createHash('sha256').update(normal).digest('hex')
}

/**
 * Serializes every sign-in that sets or links on this hash, across server instances, until the transaction ends.
 * Row locks alone cannot keep "exactly one holder" true: another account could take the same hash meanwhile.
 */
async function lockHash(q, hash) {
  if (hash !== null) await q('select pg_advisory_xact_lock(hashtextextended($1, 830))', [hash])
}

/**
 * Locks, in one statement and in id order, the account with this provider id and every account that holds `hash` in either
 * column. One statement in id order means two sign-ins never wait on each other's rows (no deadlock), even with different
 * hashes. `column` is the literal 'github_id' or 'x_id'. The suspension refusal reads `suspended_at` from these locked rows:
 * an admin suspension takes no hash lock, so a separate unlocked read could miss one that commits between two reads.
 * Returns `{ found, holders }`: the account with the provider id (or null), and the holders of `hash` (none for a null hash).
 */
async function lockAccounts(q, column, providerId, hash) {
  const { rows } = await q(
    `select id, github_id, x_id, suspended_at, github_email_hash, x_email_hash from users
      where ${column} = $1 or ($2::text is not null and (github_email_hash = $2 or x_email_hash = $2))
      order by id for update`,
    [providerId, hash]
  )
  const found = rows.find((r) => r[column] !== null && String(r[column]) === String(providerId)) ?? null
  const holders = hash === null ? [] : rows.filter((r) => r.github_email_hash === hash || r.x_email_hash === hash)
  return { found, holders }
}

const anySuspended = (holders) => holders.some((h) => h.suspended_at !== null)

async function auditLink(q, user, provider) {
  await recordAdminAction(q, {
    actor: { uid: user.id, gh: user.github_id, login: user.login, surface: 'web' },
    action: provider === 'x' ? 'link_x' : 'link_github',
    outcome: 'done',
    details: { provider }
  })
}

/**
 * GitHub web sign-in. `github` is the GitHub profile. `email` is `{ known: false }` when the emails call failed (the stored
 * hash is kept), or `{ known: true, hash }` with the hash of the verified primary email, or null when GitHub marks none.
 * Resolves to `{ user, linked }` (`user` null when refused), where `linked` is 'github' when this sign-in linked a GitHub id to an X-only account.
 */
export async function signInWithGithub(github, email) {
  const known = email?.known === true
  const hash = known ? (email.hash ?? null) : null
  return transaction(async (q) => {
    await lockHash(q, hash)
    const { found, holders } = await lockAccounts(q, 'github_id', github.id, hash)
    const exempt = found !== null && isProtectedGithubId(github.id)
    if (!exempt && anySuspended(holders)) return REFUSED
    if (found === null && hash !== null && !isProtectedGithubId(github.id)) {
      const only = holders.length === 1 ? holders[0] : null
      if (only && only.github_id === null && only.x_id !== null && only.suspended_at === null) {
        const { rows } = await q(
          `update users set github_id = $2, login = $3, name = $4, avatar_url = $5, github_email_hash = $6, updated_at = now()
            where id = $1 and github_id is null and suspended_at is null and x_email_hash = $6
            returning *`,
          [only.id, github.id, github.login, github.name ?? null, github.avatar_url ?? null, hash]
        )
        if (rows[0]) {
          await auditLink(q, rows[0], 'github')
          return { user: rows[0], linked: 'github' }
        }
      }
    }
    const { rows } = await q(
      `insert into users (github_id, login, name, avatar_url, github_email_hash)
       values ($1, $2, $3, $4, $6)
       on conflict (github_id) do update set
         login = excluded.login,
         name = excluded.name,
         avatar_url = excluded.avatar_url,
         github_email_hash = case when $5 then excluded.github_email_hash else users.github_email_hash end,
         updated_at = now()
       returning *`,
      [github.id, github.login, github.name ?? null, github.avatar_url ?? null, known, hash]
    )
    return { user: rows[0], linked: null }
  })
}

/**
 * X web sign-in. `x` is `{ id, username, name, avatar_url }` from GET /2/users/me. `hash` is the hash of the confirmed
 * email, or null when X returned none. Resolves to `{ user, linked }` (`user` null when refused), where `linked` is 'x' when this sign-in set the
 * X id on an existing GitHub account.
 */
export async function signInWithX(x, hash) {
  return transaction(async (q) => {
    await lockHash(q, hash)
    const { found, holders } = await lockAccounts(q, 'x_id', x.id, hash)
    const exempt = found !== null && found.github_id !== null && isProtectedGithubId(found.github_id)
    if (!exempt && anySuspended(holders)) return REFUSED
    if (found === null && hash !== null) {
      const only = holders.length === 1 ? holders[0] : null
      if (only && only.x_id === null && only.github_id !== null && only.suspended_at === null && !isProtectedGithubId(only.github_id)) {
        const { rows } = await q(
          `update users set x_id = $2, x_email_hash = $3, updated_at = now()
            where id = $1 and x_id is null and suspended_at is null and github_email_hash = $3
              and github_id <> all($4::bigint[])
            returning *`,
          [only.id, x.id, hash, protectedGithubIds()]
        )
        if (rows[0]) {
          await auditLink(q, rows[0], 'x')
          return { user: rows[0], linked: 'x' }
        }
      }
    }
    // An account found by x_id, or a new X-only account. The profile fields are the X ones only on an X-only account:
    // a linked account keeps its GitHub login, name and picture.
    const { rows } = await q(
      `insert into users (x_id, login, name, avatar_url, x_email_hash)
       values ($1, $2, $3, $4, $5)
       on conflict (x_id) do update set
         login = case when users.github_id is null then excluded.login else users.login end,
         name = case when users.github_id is null then excluded.name else users.name end,
         avatar_url = case when users.github_id is null then excluded.avatar_url else users.avatar_url end,
         x_email_hash = excluded.x_email_hash,
         updated_at = now()
       returning *`,
      [x.id, x.username, x.name ?? null, x.avatar_url ?? null, hash]
    )
    return { user: rows[0], linked: null }
  })
}
