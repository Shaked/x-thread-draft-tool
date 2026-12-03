import { ipAddress } from '@vercel/functions'
import { query } from '../db.js'
import { logError } from '../log-error.js'
import { verifiedPayload } from '../session.js'
import { openDraft } from '../data-keys.js'
import { scheduleShareViewCleanup } from '../share/retention.js'
import { recordShareView } from '../share/views.js'
import { linkOrigin, signPosts } from '../image-links.js'
import { extractTokenAndFormat, htmlResponse, renderHtml, renderMarkdown, textResponse } from '../share/render.js'

const EXPIRED_TEXT = 'This link has expired or was already used.'
const EXPIRED_HTML = `<h1>Link expired or invalid</h1><p>${EXPIRED_TEXT}</p>`

function gone(format) {
  return format === 'html' ? htmlResponse(EXPIRED_HTML, 410) : textResponse(`Link expired or invalid. ${EXPIRED_TEXT}`, 410)
}

/**
 * GET /api/share/:token[.md|.html] (public).
 * A link works only before expires_at (a row with none expires one hour after creation). A one-time
 * link is consumed in one atomic UPDATE, so it works exactly once even under concurrent requests.
 * A reusable link (one_time false) only records the read time.
 */
async function getShare({ request, url, path }) {
  const pathUrl = new URL(url.href)
  pathUrl.pathname = `/${path}`
  const { token, format } = extractTokenAndFormat(pathUrl)
  if (!token) {
    return format === 'html' ? htmlResponse('<h1>Invalid token</h1>', 400) : textResponse('Invalid token', 400)
  }

  const consumed = await query(
    `update share_tokens
        set used = case when one_time then true else used end,
            used_at = now()
      where token = $1
        and coalesce(expires_at, created_at + interval '1 hour') > now()
        and (one_time = false or used = false)
        and not exists (select 1 from drafts d join users u on u.id = d.user_id
                         where d.id = share_tokens.draft_id and u.suspended_at is not null)
      returning draft_id`,
    [token]
  )
  if (!consumed.rows[0]) return gone(format)

  const { rows } = await query(
    `select d.user_id, d.title, d.posts, d.created_at,
            coalesce(u.name, u.login) as author_name,
            u.login as author_handle,
            u.avatar_url as author_avatar,
            coalesce(u.ui_flags ->> 'share_views', 'off') as share_views
       from drafts d
       left join users u on u.id = d.user_id
      where d.id = $1 and not d.locked`,
    [consumed.rows[0].draft_id]
  )
  // A locked draft (#394) has no text the server can show: its share page comes with the browser editor (a later step).
  if (!rows[0]) return gone(format)

  const row = rows[0]
  // The owner's sealed values are opened with the owner's key, not the reader's (the reader has none). No statement unless one looks sealed.
  const opened = await openDraft({ uid: row.user_id }, { id: consumed.rows[0].draft_id, title: row.title, posts: row.posts })
  const payload = {
    title: opened.title || '',
    // Private images get a signed link that lives 10 minutes (#387); public (old) images keep their URL.
    posts: signPosts(opened.posts || [], linkOrigin(request), row.user_id),
    author_name: row.author_name || null,
    author_handle: row.author_handle || null,
    author_avatar: row.author_avatar || null,
    created_at: row.created_at ? new Date(row.created_at).toISOString() : null
  }

  const response =
    format === 'html'
      ? htmlResponse(renderHtml(payload, { viewNotice: row.share_views === 'on' }), 200)
      : textResponse(renderMarkdown(payload.title, payload.posts), 200)
  // After the answer is built, like the recording: the cleanup must not queue ahead of the foreground queries.
  scheduleShareViewCleanup()
  if (row.share_views === 'on') await recordView({ request, draftId: consumed.rows[0].draft_id, ownerId: row.user_id, token, format })
  return response
}

// Only after the answer is built and only for an owner who switched views on. The viewer is read from the cookie's
// signature alone (no database, never authenticate), so a bad cookie, a suspended viewer or a view-as claim cannot
// change the answer. Nothing here throws.
async function recordView({ request, draftId, ownerId, token, format }) {
  try {
    const viewer = await verifiedPayload(request)
    recordShareView({
      draftId,
      ownerId,
      token,
      format,
      viewerUserId: typeof viewer?.uid === 'string' ? viewer.uid : null,
      ip: ipAddress(request) ?? null,
      country: request.headers.get('x-vercel-ip-country'),
      userAgent: request.headers.get('user-agent')
    })
  } catch (err) {
    logError('[share-views] record failed', err)
  }
}

export const shareRoutes = [{ method: 'GET', path: '/share/:token', handler: getShare }]
