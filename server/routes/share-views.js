// The owner reads and clears the views of their share links (E636 task S4, #672).
// Owner only: another user and an unknown draft are both 404; a view-as caller is refused (403) before any query.
// Shown to the owner (plan D1, D4, D6): a signed-in viewer by GitHub login, name and avatar and never by IP; an anonymous
// viewer by IP prefix (/24 or /48) and country only; bots and AI apps as kind "app", not counted in the totals.
// Nothing here reads a token, a raw IP, a raw user agent or any draft text.
import { query } from '../db.js'
import { json } from '../http.js'
import { requireUser } from '../session.js'
import { redactForViewAs } from '../view-as-redact.js'
import { isUuid, notFound } from './drafts.js'

const iso = (value) => new Date(value).toISOString()

// ua_summary is "Chrome on Windows, desktop" (people) or "ClaudeBot, AI app" / "Googlebot, bot": the device is the last word.
const deviceOf = (summary) => (typeof summary === 'string' && summary.includes(', ') ? summary.split(', ').at(-1) : null)

function viewerOf(row) {
  const common = { link_ref: row.link_ref, views: row.views, first_seen_at: iso(row.first_seen_at), last_seen_at: iso(row.last_seen_at), country: row.country }
  if (row.is_bot) return { kind: 'app', name: row.ua_summary, ...common }
  if (row.viewer_user_id) {
    return { kind: 'user', login: row.login, name: row.name || row.login, avatar_url: row.avatar_url, device: deviceOf(row.ua_summary), ...common }
  }
  return { kind: 'anonymous', ip_prefix: row.ip_prefix, device: deviceOf(row.ua_summary), ...common }
}

/**
 * GET /api/drafts/:id/share-views: { total_views, unique_viewers, viewers }. Newest first, one entry per viewer and link.
 * total_views and unique_viewers leave out bots and AI apps. One statement after the session check.
 */
async function getShareViews({ request, params }) {
  const session = await requireUser(request)
  redactForViewAs(session, 'open')
  if (!isUuid(params.id)) throw notFound()
  const { rows } = await query(
    `select exists (select 1 from drafts where id = $1 and user_id = $2) as owned,
            coalesce((select jsonb_agg(to_jsonb(x) order by x.last_seen_at desc)
                        from (select v.link_ref, v.dedupe_key, v.is_bot, v.viewer_user_id, v.ip_prefix, v.country, v.ua_summary,
                                     sum(v.views)::int as views, min(v.first_seen_at) as first_seen_at, max(v.last_seen_at) as last_seen_at,
                                     max(u.login) as login, max(u.name) as name, max(u.avatar_url) as avatar_url
                                from share_link_views v left join users u on u.id = v.viewer_user_id
                               where v.draft_id = $1 and v.owner_id = $2
                               group by v.link_ref, v.dedupe_key, v.is_bot, v.viewer_user_id, v.ip_prefix, v.country, v.ua_summary) x),
                     '[]'::jsonb) as viewers`,
    [params.id, session.uid]
  )
  if (!rows[0]?.owned) throw notFound()
  // One entry per signed-in viewer and link, whatever network or browser they used: the newest row gives device and country.
  const merged = []
  const byUser = new Map()
  for (const row of rows[0].viewers) { // newest first
    if (row.is_bot || !row.viewer_user_id) {
      merged.push(row)
      continue
    }
    const key = `${row.link_ref}|${row.viewer_user_id}`
    const seen = byUser.get(key)
    if (!seen) {
      const copy = { ...row }
      byUser.set(key, copy)
      merged.push(copy)
    } else {
      seen.views += row.views
      if (row.first_seen_at < seen.first_seen_at) seen.first_seen_at = row.first_seen_at
    }
  }
  const viewers = merged.map(viewerOf)
  const counted = rows[0].viewers.filter((row) => !row.is_bot)
  return json({
    total_views: counted.reduce((sum, row) => sum + row.views, 0),
    unique_viewers: new Set(counted.map((row) => row.dedupe_key)).size,
    viewers
  })
}

/** DELETE /api/drafts/:id/share-views: owner only. Every recorded view of the draft is removed. */
async function clearShareViews({ request, params }) {
  const session = await requireUser(request)
  redactForViewAs(session, 'open')
  if (!isUuid(params.id)) throw notFound()
  const { rows } = await query(
    `with owned as (select id from drafts where id = $1 and user_id = $2),
          gone as (delete from share_link_views where draft_id = $1 and owner_id = $2 and exists (select 1 from owned) returning 1)
     select exists (select 1 from owned) as owned, (select count(*) from gone)::int as cleared`,
    [params.id, session.uid]
  )
  if (!rows[0]?.owned) throw notFound()
  return json({ ok: true, cleared: rows[0].cleared })
}

export const shareViewRoutes = [
  { method: 'GET', path: '/drafts/:id/share-views', handler: getShareViews, ci: true },
  { method: 'DELETE', path: '/drafts/:id/share-views', handler: clearShareViews, ci: true }
]
