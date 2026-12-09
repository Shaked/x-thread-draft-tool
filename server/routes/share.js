import { ipAddress } from '@vercel/functions'
import { query } from '../db.js'
import { logError } from '../log-error.js'
import { verifiedPayload } from '../session.js'
import { openDraft } from '../data-keys.js'
import { scheduleShareViewCleanup } from '../share/retention.js'
import { recordShareView } from '../share/views.js'
import { linkOrigin, signPosts } from '../image-links.js'
import { PRIVATE_LINK } from '../locked-drafts.js'
import { flagJoin, flagValueSql } from '../admin/flag-sql.js'
import { extractTokenAndFormat, htmlResponse, jsonResponse, renderHtml, renderMarkdown, textResponse } from '../share/render.js'

const EXPIRED_TEXT = 'This link has expired or was already used.'
const EXPIRED_HTML = `<h1>Link expired or invalid</h1><p>${EXPIRED_TEXT}</p>`

function gone(format) {
  return format === 'html' ? htmlResponse(EXPIRED_HTML, 410) : textResponse(`Link expired or invalid. ${EXPIRED_TEXT}`, 410)
}

/** 410 for the text and HTML answers of a locked draft's link: the draft is read only in a browser, with the key after the #. */
function privateLink(format) {
  return format === 'html' ? htmlResponse(`<h1>Private draft</h1><p>${PRIVATE_LINK}</p>`, 410) : textResponse(PRIVATE_LINK, 410)
}

/** The answer for a locked draft's link: the ciphertext, which the page decrypts with the key after the # of the link (the server cannot). */
async function sealedAnswer({ request, row, draftId, snapshot, token }) {
  const response = jsonResponse({
    locked: true,
    snapshot,
    // The page shows the same view notice as the HTML share page when the owner records views.
    view_notice: row.share_views === 'on',
    author_name: row.author_name || null,
    author_handle: row.author_handle || null,
    author_avatar: row.author_avatar || null,
    created_at: row.created_at ? new Date(row.created_at).toISOString() : null
  })
  scheduleShareViewCleanup()
  if (row.share_views === 'on') await recordView({ request, draftId, ownerId: row.user_id, token, format: 'html' })
  return response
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

  // A link of a locked draft (#397) holds an encrypted snapshot: only `?format=sealed` reads it. The text and HTML answers are
  // 410 and do not use the link up (a one-time link stays good for the browser page).
  const sealed = format === 'sealed'
  const consumed = await query(
    `update share_tokens
        set used = case when one_time then true else used end,
            used_at = now()
      where token = $1
        and coalesce(expires_at, created_at + interval '1 hour') > now()
        and (one_time = false or used = false)
        and (snapshot is not null) = $2
        and not exists (select 1 from drafts d join users u on u.id = d.user_id
                         where d.id = share_tokens.draft_id and u.suspended_at is not null)
      returning draft_id, snapshot`,
    [token, sealed]
  )
  if (!consumed.rows[0]) {
    if (sealed) return gone('html')
    const { rows: locked } = await query(
      `select 1 from share_tokens
        where token = $1 and snapshot is not null
          and coalesce(expires_at, created_at + interval '1 hour') > now() and (one_time = false or used = false)`,
      [token]
    )
    return locked[0] ? privateLink(format) : gone(format)
  }

  const { rows } = await query(
    `select d.user_id, d.title, d.posts, d.created_at,
            coalesce(u.name, u.login) as author_name,
            u.login as author_handle,
            u.avatar_url as author_avatar,
            ${flagValueSql('off')} as share_views
       from drafts d
       left join users u on u.id = d.user_id
       ${flagJoin('share_views')}
      where d.id = $1 and d.locked = $2`,
    [consumed.rows[0].draft_id, sealed]
  )
  if (!rows[0]) return gone(format)

  const row = rows[0]
  if (sealed) return sealedAnswer({ request, row, draftId: consumed.rows[0].draft_id, snapshot: consumed.rows[0].snapshot, token })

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
  if (row.share_views === 'on') await recordView({ request, draftId: consumed.rows[0].draft_id, ownerId: row.user_id, token, format, refresh: new URL(request.url).searchParams.get('refresh') === '1' })
  return response
}

// Only after the answer is built and only for an owner who switched views on. The viewer is read from the cookie's
// signature alone (no database, never authenticate), so a bad cookie, a suspended viewer or a view-as claim cannot
// change the answer. Nothing here throws.
async function recordView({ request, draftId, ownerId, token, format, refresh = false }) {
  try {
    const viewer = await verifiedPayload(request)
    recordShareView({
      draftId,
      ownerId,
      token,
      format,
      refresh,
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
