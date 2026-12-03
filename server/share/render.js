// Pure renderers for the share endpoint. No Node, Deno or database imports,
// so the same module runs in the API function and in unit/e2e tests.
//
// Types are documented with JSDoc typedefs below.

import { X_CSS, X_VARS_DARK } from './x-css.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * @typedef {"md" | "html" | "sealed"} Format
 */

/**
 * @typedef {string | { url?: string }} ImageEntry
 */

/**
 * @typedef {{ id?: string, text?: string, images?: ImageEntry[], embeddedTweet?: string | null }} Post
 */

/**
 * @typedef {{ title: string, posts: Post[], author_name: string | null, author_handle: string | null, author_avatar: string | null, created_at: string | null }} Payload
 */

function response(body, contentType, status = 200) {
  // Build headers via the Headers constructor (rather than a plain object) so
  // Content-Type is preserved verbatim by every edge-runtime/gateway combo.
  // Content-Disposition: inline is set explicitly so the browser never
  // interprets a `.html` URL as a downloadable attachment.
  const headers = new Headers()
  headers.set('Content-Type', `${contentType}; charset=utf-8`)
  headers.set('Content-Disposition', 'inline')
  headers.set('Cache-Control', 'no-store')
  headers.set('X-Robots-Tag', 'noindex')
  headers.set('Access-Control-Allow-Origin', '*')
  headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey, x-client-info')
  return new Response(body, { status, headers })
}

/** A share answer that is JSON (the sealed snapshot of a locked draft, #397). */
export function jsonResponse(body, status = 200) {
  return response(JSON.stringify(body), 'application/json', status)
}

export function textResponse(body, status = 200) {
  return response(body, 'text/markdown', status)
}

// Share HTML is user-controlled. The CSP sandbox gives it an opaque origin (no cookie, no same-origin
// fetch), blocks scripts, and allows only https/data images and inline styles.
export const SHARE_HTML_CSP =
  "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src https: data:; style-src 'unsafe-inline'"

export function htmlResponse(body, status = 200) {
  const res = response(body, 'text/html', status)
  res.headers.set('Content-Security-Policy', SHARE_HTML_CSP)
  return res
}

/** Returns the URL string only when it parses and its scheme is https:, else null. */
export function httpsUrl(value) {
  if (typeof value !== 'string') return null
  try {
    return new URL(value).protocol === 'https:' ? value : null
  } catch {
    return null
  }
}

export function extractTokenAndFormat(url) {
  // Format selection, in order of precedence:
  //   1. ?format=html|md|sealed  query parameter (sealed: the encrypted snapshot of a locked draft, #397)
  //   2. .html / .md      path extension
  //   3. default          markdown
  // The query-param form exists because some CDN/gateway combos override
  // Content-Type for `.html` URLs; using a query param sidesteps that.
  const queryFormat = url.searchParams.get('format')
  const parts = url.pathname.split('/').filter(Boolean)
  let last = parts[parts.length - 1] || ''
  let format = 'md'

  if (last.endsWith('.html')) {
    format = 'html'
    last = last.slice(0, -5)
  } else if (last.endsWith('.md')) {
    format = 'md'
    last = last.slice(0, -3)
  }

  if (queryFormat === 'html') format = 'html'
  else if (queryFormat === 'md') format = 'md'
  else if (queryFormat === 'sealed') format = 'sealed'

  return { token: UUID_RE.test(last) ? last : null, format }
}

export function imageUrl(img) {
  if (!img) return null
  if (typeof img === 'string') return img
  return img.url || null
}

export function renderMarkdown(title, posts) {
  const total = posts.length
  let md = `# ${title || 'Thread'}\n\n`

  posts.forEach((post, i) => {
    md += `## ${i + 1}/${total}\n\n`
    md += `${post.text || ''}\n\n`

    const images = post.images || []
    if (images.length > 0) {
      images.forEach((img, idx) => {
        const url = imageUrl(img)
        if (url) md += `![Image ${idx + 1}](${url})\n`
      })
      md += '\n'
    }

    if (post.embeddedTweet) md += `> Embedded tweet: ${post.embeddedTweet}\n\n`
  })

  return md
}

const RTL_RE = /[\u0591-\u07FF\u200F\u202B\u202E\uFB1D-\uFDFD\uFE70-\uFEFC]/

export function isRTL(text) {
  return RTL_RE.test(text)
}

export function htmlEscape(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const URL_RE = /(https?:\/\/[^\s<]+)/g

export function linkify(escaped) {
  return escaped.replace(URL_RE, (m) => {
    const trimmed = m.replace(/[.,;:!?)\]]+$/, '')
    const trail = m.slice(trimmed.length)
    return `<a class="x-link" href="${trimmed}" target="_blank" rel="noopener noreferrer">${trimmed}</a>${trail}`
  })
}

export function renderText(text) {
  if (!text) return ''
  return linkify(htmlEscape(text)).replace(/\n/g, '<br>')
}

function formatDate(d) {
  const day = d.getDate().toString().padStart(2, '0')
  const month = (d.getMonth() + 1).toString().padStart(2, '0')
  const year = d.getFullYear()
  return `${day}/${month}/${year}`
}

export function tweetIdFrom(url) {
  const m = url.match(/status\/(\d+)/)
  return m ? m[1] : null
}

export function renderImages(images) {
  const urls = images.map(imageUrl).map(httpsUrl).filter((u) => !!u)
  if (urls.length === 0) return ''

  const layout = urls.length === 1 ? 'one' : urls.length === 2 ? 'two' : urls.length === 3 ? 'three' : 'four'
  const items = urls
    .map(
      (u, i) =>
        `<a class="x-media-item" href="${htmlEscape(u)}" target="_blank" rel="noopener noreferrer">` +
        `<img src="${htmlEscape(u)}" alt="Image ${i + 1}" loading="lazy" decoding="async">` +
        `</a>`
    )
    .join('')

  return `<div class="x-media x-media-${layout}">${items}</div>`
}

export function renderEmbed(url) {
  if (!httpsUrl(url)) return ''
  const safeUrl = htmlEscape(url)
  const id = tweetIdFrom(url)
  if (!id) {
    return `<div class="x-embed x-embed-fallback"><a class="x-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a></div>`
  }
  return (
    `<div class="x-embed">` +
    `<blockquote class="twitter-tweet" data-theme="dark" data-conversation="none" data-dnt="true">` +
    `<a class="x-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a>` +
    `</blockquote>` +
    `</div>`
  )
}

function actionBar() {
  return `
    <div class="x-actions" aria-hidden="true">
      <span class="x-action">
        <svg viewBox="0 0 24 24" width="18" height="18"><path d="M1.751 10c0-4.42 3.584-8 8.005-8h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.96-1.607 5.68-4.196 7.11l-8.054 4.46v-3.69h-.067c-4.49.1-8.183-3.51-8.183-8.01zm8.005-6c-3.317 0-6.005 2.69-6.005 6 0 3.37 2.77 6.08 6.138 6.01l.351-.01h1.761v2.3l5.087-2.81c1.951-1.08 3.163-3.13 3.163-5.36 0-3.39-2.744-6.13-6.129-6.13H9.756z"/></svg>
        <span>Reply</span>
      </span>
      <span class="x-action">
        <svg viewBox="0 0 24 24" width="18" height="18"><path d="M4.5 3.88l4.432 4.14-1.364 1.46L5.5 7.55V16c0 1.1.896 2 2 2H13v2H7.5c-2.209 0-4-1.79-4-4V7.55L1.432 9.48.068 8.02 4.5 3.88zM16.5 6H11V4h5.5c2.209 0 4 1.79 4 4v8.45l2.068-1.93 1.364 1.46-4.432 4.14-4.432-4.14 1.364-1.46 2.068 1.93V8c0-1.1-.896-2-2-2z"/></svg>
        <span>Repost</span>
      </span>
      <span class="x-action">
        <svg viewBox="0 0 24 24" width="18" height="18"><path d="M16.697 5.5c-1.222-.06-2.679.51-3.89 2.16l-.805 1.09-.806-1.09C9.984 6.01 8.526 5.44 7.304 5.5c-1.243.07-2.349.78-2.91 1.91-.552 1.12-.633 2.78.479 4.82 1.074 1.97 3.257 4.27 7.129 6.61 3.87-2.34 6.052-4.64 7.126-6.61 1.111-2.04 1.03-3.7.477-4.82-.561-1.13-1.666-1.84-2.908-1.91zm4.187 7.69c-1.351 2.48-4.001 5.12-8.379 7.67l-.503.3-.504-.3c-4.379-2.55-7.029-5.19-8.382-7.67-1.36-2.5-1.41-4.86-.514-6.67.887-1.79 2.647-2.91 4.601-3.01 1.651-.09 3.368.56 4.798 2.01 1.429-1.45 3.146-2.1 4.796-2.01 1.954.1 3.714 1.22 4.601 3.01.896 1.81.846 4.17-.514 6.67z"/></svg>
        <span>Like</span>
      </span>
      <span class="x-action">
        <svg viewBox="0 0 24 24" width="18" height="18"><path d="M8.75 21V3h2v18h-2zM18 21V8.5h2V21h-2zM4 21l.004-10h2L6 21H4zm9.248 0v-7h2v7h-2z"/></svg>
        <span>Views</span>
      </span>
      <span class="x-action x-action-end">
        <svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 4.5C4 3.12 5.119 2 6.5 2h11C18.881 2 20 3.12 20 4.5v18.44l-8-5.71-8 5.71V4.5zM6.5 4c-.276 0-.5.22-.5.5v14.56l6-4.29 6 4.29V4.5c0-.28-.224-.5-.5-.5h-11z"/></svg>
      </span>
      <span class="x-action">
        <svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 2.59l5.7 5.7-1.41 1.42L13 6.41V16h-2V6.41l-3.3 3.3-1.41-1.42L12 2.59zM21 15l-.02 3.51c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z"/></svg>
      </span>
    </div>
  `
}

function avatarHtml(name, avatar) {
  if (httpsUrl(avatar)) {
    return `<img class="x-avatar" src="${htmlEscape(avatar)}" alt="${htmlEscape(name)}" loading="lazy">`
  }
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?'
  return `<div class="x-avatar x-avatar-fallback">${htmlEscape(initial)}</div>`
}

function verifiedBadge() {
  return `<svg class="x-verified" viewBox="0 0 22 22" width="18" height="18" aria-label="Verified"><path d="M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z"/></svg>`
}

// The line viewers see when the owner has the share-view log on (E636 task S2, #670). One line per language; each has its own direction.
export const VIEW_NOTICE_EN = 'The author can see when this link was opened and how often, your country and part of your IP address, your browser and device, and your GitHub name and picture if you are signed in.'
export const VIEW_NOTICE_HE = 'המחבר/ת יכול/ה לראות מתי הקישור הזה נפתח וכמה פעמים, את המדינה וחלק מכתובת ה-IP שלך, את הדפדפן והמכשיר, ואת השם והתמונה שלך ב-GitHub אם התחברת.'
const VIEW_NOTICE_CSS = '.x-view-notices{margin:0;padding:16px;color:#71767b;font-size:13px;line-height:1.4}.x-view-notice{margin:0 0 6px}'

function viewNoticeHtml() {
  const line = (lang, dir, text) => `<p class="x-view-notice" lang="${lang}" dir="${dir}">${text}</p>`
  return `<footer class="x-view-notices">${line('en', 'ltr', VIEW_NOTICE_EN)}${line('he', 'rtl', VIEW_NOTICE_HE)}</footer>`
}

export function renderHtml(payload, { viewNotice = false } = {}) {
  const title = payload.title || 'Thread'
  const posts = payload.posts || []
  const authorName = payload.author_name || 'Author'
  const authorHandle = payload.author_handle || 'author'
  const created = payload.created_at ? new Date(payload.created_at) : new Date()
  const dateStr = formatDate(created)
  const avatarMarkup = avatarHtml(authorName, payload.author_avatar)

  const hasEmbed = posts.some((p) => !!httpsUrl(p.embeddedTweet))

  const postsHtml = posts
    .map((post, i) => {
      const text = post.text || ''
      const dir = isRTL(text) ? 'rtl' : 'ltr'
      const images = renderImages(post.images || [])
      const embed = post.embeddedTweet ? renderEmbed(post.embeddedTweet) : ''
      const isLast = i === posts.length - 1

      return `
        <article class="x-post${isLast ? ' x-post-last' : ''}" dir="${dir}">
          <div class="x-post-left">
            ${avatarMarkup}
            ${isLast ? '' : '<div class="x-thread-line"></div>'}
          </div>
          <div class="x-post-body">
            <header class="x-post-head">
              <span class="x-name">${htmlEscape(authorName)}</span>
              ${verifiedBadge()}
              <span class="x-meta" dir="ltr">@${htmlEscape(authorHandle)} · ${dateStr}</span>
            </header>
            <div class="x-text" dir="${dir}">${renderText(text)}</div>
            ${images}
            ${embed}
            ${actionBar()}
          </div>
        </article>
      `
    })
    .join('')

  // The CSP blocks this script; it stays so the markup is unchanged. The blockquote link still shows.
  const widgetScript = hasEmbed
    ? '<script async src="https://platform.twitter.com/widgets.js" charset="utf-8"></script>'
    : ''

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${htmlEscape(title)}</title>
<style>:root { color-scheme: dark; ${X_VARS_DARK} }${X_CSS}${viewNotice ? VIEW_NOTICE_CSS : ''}</style>
</head>
<body>
  <div class="x-app">
    <header class="x-header">
      <h1 class="x-header-title">Post</h1>
    </header>
    <main class="x-thread">
      ${postsHtml}
    </main>
    ${viewNotice ? viewNoticeHtml() : ''}
  </div>
  ${widgetScript}
</body>
</html>`
}
