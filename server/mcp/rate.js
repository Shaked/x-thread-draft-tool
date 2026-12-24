// Tool-call rate limit for the MCP server (plan M8): at most 120 tools/call per user per minute.
// One upsert per call; the count is per minute (date_trunc), so the window resets on its own.
// Plan P4: the token check and the count are one statement (`authorizeAndCount`).
// Rows are kept for 8 days (cleanupExpired in server/oauth/tokens.js): the admin statistics read the last 7.
import { query } from '../db.js'
import { hashToken } from '../tokens.js'
import { clientFamily } from '../metrics/client-family.js'
import { dataKeyColumns, dataKeysOf } from '../data-keys.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'

const TOOL_CALLS_PER_MINUTE = 120
export const RATE_LIMIT_MESSAGE = 'Rate limit reached: at most 120 tool calls per minute. Wait one minute.'

// #984: the flag mcp_write_card for this account, in the same statement (its default when no row is stored or the audience does not cover it).
const WRITE_CARD = flagValueSql('get_draft_only', { ff: 'wc', u: 'u' })
// #1053: whether the writing rules tools are listed and callable for this account, in the same statement.
const WRITING_RULES = flagValueSql('off', { ff: 'wr', u: 'u' })

// The same checks as resolveAccess (server/oauth/tokens.js).
// The client's kind, client_id and redirect URIs give its app family (O3, client-family.js); client_id is not returned.
const tokenOwner = withFlag => `
  select g.id as grant_id, u.id as uid, u.github_id, u.login, u.suspended_at, g.resource,
         (g.resource like '%/api/mcp') as admin, c.kind as client_kind, c.client_id, c.redirect_uris, c.client_name,
         exists (select 1 from user_keys k where k.user_id = u.id) as has_key,
         ${dataKeyColumns('u.id')}, ${withFlag ? WRITE_CARD : 'null'} as write_card, ${withFlag ? WRITING_RULES : 'null'} as writing_rules
    from oauth_tokens t join oauth_grants g on g.id = t.grant_id join users u on u.id = g.user_id
    join oauth_clients c on c.client_id = g.client_id ${withFlag ? `${flagJoin('mcp_write_card', 'wc')} ${flagJoin('writing_rules', 'wr')}` : ''}
   where t.token_hash = $1 and t.kind = 'access' and t.expires_at > now()
     and g.revoked_at is null and g.resource = $2`

// Keep authorization and counting in the same statement even when the optional flag is unavailable.
function authorizeSql(count, withFlag) {
  const owner = tokenOwner(withFlag)
  if (!count) return owner
  return `
  with a as (${owner}), r as (
    insert into mcp_rate_limits (user_id, minute, calls)
    select uid, date_trunc('minute', now()), 1 from a where suspended_at is null
    on conflict (user_id, minute) do update set calls = mcp_rate_limits.calls + 1
    returning calls
  )
  select a.*, (select calls from r) as calls from a`
}

// One count for an admin tool call (plan A3). Separate from authorizeSql, so a normal call's statement is unchanged.
const COUNT_ONE = `
  insert into mcp_rate_limits (user_id, minute, calls)
  values ($1, date_trunc('minute', now()), 1)
  on conflict (user_id, minute) do update set calls = mcp_rate_limits.calls + 1
  returning calls`

/** Counts one admin tool call for `uid` in this minute. True when it is within the limit. */
export async function withinToolRate(uid) {
  const { rows } = await query(COUNT_ONE, [uid])
  return rows[0].calls <= TOOL_CALLS_PER_MINUTE
}

/**
 * Checks the OAuth access token for `resource` and, when `count` is true, counts one tools/call.
 * Returns null when the token is not valid, else the caller with `withinRate` (true when the call
 * was not counted or is within the limit).
 */
export async function authorizeAndCount(token, resource, count) {
  const params = [hashToken(token), resource]
  const { rows } = await query(authorizeSql(count, true), params).catch(error => {
    // Undefined table/column or denied access means PostgreSQL rejected the whole statement.
    // A lost response is ambiguous, so never replay a count after a transport error.
    if (!['42P01', '42703', '42501'].includes(error.code)) throw error
    return query(authorizeSql(count, false), params)
  })
  const row = rows[0]
  if (!row) return null
  return {
    uid: row.uid,
    gh: String(row.github_id),
    login: row.login,
    via: 'oauth',
    grantId: row.grant_id,
    family: clientFamily({ kind: row.client_kind, client_id: row.client_id, redirect_uris: row.redirect_uris }),
    clientName: row.client_name,
    resource: row.resource,
    suspended: row.suspended_at !== null,
    admin: row.admin === true,
    hasKey: row.has_key === true, // #394 PR B: only a user with a key can have a locked draft (server/sealed-writes.js)
    dataKeys: dataKeysOf(row), // H13b: the caller's wrapped active user key and the cutover flag, in the same statement
    writeCard: row.write_card === 'every_write', // #984: the write tools draw their card (the flag mcp_write_card), in the same statement
    writingRules: row.writing_rules === 'on', // #1053
    withinRate: (row.calls ?? 0) <= TOOL_CALLS_PER_MINUTE
  }
}
