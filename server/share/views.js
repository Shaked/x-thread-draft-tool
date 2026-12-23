// Share-link views (E636 tasks S1 and S3). The helpers are pure; only recordShareView, at the end, writes (one statement).
// None of them keeps a raw IP address, a token or a raw user agent. The outputs are a /24 or /48 prefix, a 16 hex
// character reference, a summary made only of fixed words, and a key built from those.
import { createHash } from 'node:crypto'
import { waitUntil } from '@vercel/functions'
import { query } from '../db.js'
import { logError } from '../log-error.js'
import { outsideRequest } from '../perf.js'

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const IPV4_MAPPED = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i

// The eight 16-bit groups of an IPv6 address, or null when the text is not one (zone ids and embedded IPv4 are not).
function ipv6Groups(text) {
  if (!/^[0-9a-f:]+$/i.test(text) || text.includes(':::')) return null
  const halves = text.split('::')
  if (halves.length > 2) return null
  const split = (part) => (part === '' ? [] : part.split(':'))
  const head = split(halves[0])
  const tail = halves.length === 2 ? split(halves[1]) : []
  const gap = 8 - head.length - tail.length
  if (halves.length === 2 ? gap < 1 : gap !== 0) return null
  const parts = [...head, ...Array(gap).fill('0'), ...tail]
  if (!parts.every((part) => /^[0-9a-f]{1,4}$/i.test(part))) return null
  return parts.map((part) => Number.parseInt(part, 16))
}

/**
 * The network prefix of a client address, so no single visitor is named: IPv4 to /24 ("203.0.113.0/24"),
 * IPv6 to /48 ("2001:db8:abcd::/48"). An IPv4-mapped IPv6 address counts as IPv4. Anything else gives null.
 */
export function ipPrefix(input) {
  if (typeof input !== 'string') return null
  const ip = input.trim()
  const mapped = ip.match(IPV4_MAPPED)
  const v4 = (mapped ? mapped[1] : ip).match(IPV4)
  if (v4) {
    const octets = v4.slice(1).map(Number)
    if (octets.some((octet) => octet > 255)) return null
    return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`
  }
  const groups = ipv6Groups(ip)
  // The loopback address and the hex form of an IPv4-mapped address name no visitor's network: no prefix.
  if (!groups || (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1)) return null
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) return null
  return `${groups.slice(0, 3).map((group) => group.toString(16)).join(':')}::/48`
}

// Known robots and AI apps first: their user agents also say Chrome or Safari, so they must win over the browser names.
const AI_APPS = [
  [/ChatGPT-User/i, 'ChatGPT-User'],
  [/Claude-User/i, 'Claude-User'],
  [/GPTBot/i, 'GPTBot'],
  [/ClaudeBot/i, 'ClaudeBot'],
  [/PerplexityBot/i, 'PerplexityBot']
]
const BOTS = [
  [/Googlebot/i, 'Googlebot'],
  [/bingbot/i, 'Bingbot'],
  [/facebookexternalhit/i, 'Facebook link preview'],
  [/Twitterbot/i, 'Twitterbot'],
  [/Slackbot/i, 'Slackbot'],
  [/bot\/|\bbot\b|crawl|spider/i, 'Other bot']
]
const BROWSERS = [
  [/Edg\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'],
  [/Firefox|FxiOS/, 'Firefox'],
  [/Chrome|CriOS|Chromium/, 'Chrome'],
  [/Safari/, 'Safari']
]

const oneOf = (table, text) => table.find(([pattern]) => pattern.test(text))?.[1] ?? null

function osOf(ua) {
  if (/Android/.test(ua)) return 'Android'
  if (/iPhone|iPad|iPod/.test(ua)) return 'iOS'
  if (/Windows/.test(ua)) return 'Windows'
  if (/Macintosh|Mac OS X/.test(ua)) return 'macOS'
  if (/CrOS/.test(ua)) return 'ChromeOS'
  if (/Linux|X11/.test(ua)) return 'Linux'
  return null
}

function deviceOf(ua, os) {
  // Tablets first: an iPad Safari user agent can also carry the Mobile token.
  if (/iPad|Tablet/.test(ua) || (os === 'Android' && !/Mobile/.test(ua))) return 'tablet'
  if (/Mobi|iPhone|iPod/.test(ua)) return 'phone'
  return os ? 'desktop' : 'unknown'
}

// One reading of a user agent: a summary of fixed words, and whether it is a robot or an AI app. Null for no user agent.
function classify(input) {
  if (typeof input !== 'string' || input.trim() === '') return null
  const ua = input
  const ai = oneOf(AI_APPS, ua)
  if (ai) return { summary: `${ai}, AI app`, isBot: true }
  const bot = oneOf(BOTS, ua)
  if (bot) return { summary: `${bot}, bot`, isBot: true }
  const os = osOf(ua)
  const browser = oneOf(BROWSERS, ua) ?? 'Other browser'
  const summary = `${browser} on ${os ?? 'Other OS'}, ${deviceOf(ua, os)}`
  return { summary, isBot: false }
}

/** A short summary of a user agent from fixed words only (browser, OS, phone, tablet or desktop; or a bot or AI app). */
export function uaSummary(ua) {
  return classify(ua)?.summary ?? null
}

/** True for a robot or an AI app (such as ChatGPT-User or Googlebot). Such views are logged, labelled, and not counted in totals. */
export function uaIsBot(ua) {
  return classify(ua)?.isBot ?? false
}

/** The reference a link is known by: the first 16 hex characters of the SHA-256 of its token. The token itself is never kept. */
export function linkRef(token) {
  if (typeof token !== 'string' || token === '') return null
  return createHash('sha256').update(token).digest('hex').slice(0, 16)
}

/**
 * The key one view is deduplicated by: the viewer's account when signed in, else the IP prefix with the user agent summary.
 */
export function dedupeKey({ viewerUserId = null, ipPrefix: prefix = null, uaSummary: summary = null } = {}) {
  if (typeof viewerUserId === 'string' && viewerUserId !== '') return `user:${viewerUserId}`
  return `anon:${prefix ?? '-'}|${summary ?? '-'}`
}

const DEDUPE_MINUTES = 30
const NEW_ROWS_PER_DRAFT_PER_DAY = 500

// One statement: a view with the same dedupe_key on this draft in the last 30 minutes gets its last_seen_at moved and
// views raised by 1 (not for a page refresh, $11: that only moves last_seen_at); otherwise a row is added, unless the draft already has 500 new rows today (UTC), then nothing.
const RECORD_SQL = `
  with updated as (
    update share_link_views
       set last_seen_at = now(), views = views + (case when $11::boolean then 0 else 1 end)
     where id = (select id from share_link_views
                  where owner_id = $2 and draft_id = $1 and dedupe_key = $6
                    and last_seen_at > now() - make_interval(mins => ${DEDUPE_MINUTES})
                  order by last_seen_at desc limit 1)
    returning id
  )
  insert into share_link_views (draft_id, owner_id, link_ref, viewer_user_id, format, ip_prefix, country, ua_summary, is_bot, dedupe_key)
  select $1, $2, $3, $4, $5, $7, $8, $9, $10, $6
   where not exists (select 1 from updated)
     and (select count(*) from share_link_views
           where owner_id = $2 and draft_id = $1 and first_seen_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc') < ${NEW_ROWS_PER_DRAFT_PER_DAY}`

const COUNTRY = /^[A-Z]{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Records one successful open of a share link. Call it after the answer is built, never before. It never throws
 * and never changes the answer: a failure goes to logError, which keeps no IP, user agent or token.
 * `ip` is the x-real-ip address, `country` the x-vercel-ip-country value; a missing one is stored as null.
 */
export function recordShareView({ draftId, ownerId, token, format, refresh = false, viewerUserId = null, ip = null, country = null, userAgent = null }) {
  try {
    if (viewerUserId === ownerId) return // the owner's own view is not recorded
    const viewer = typeof viewerUserId === 'string' && UUID.test(viewerUserId) ? viewerUserId : null
    const prefix = ipPrefix(ip)
    const summary = uaSummary(userAgent)
    const code = typeof country === 'string' && COUNTRY.test(country.trim().toUpperCase()) ? country.trim().toUpperCase() : null
    const params = [
      draftId, ownerId, linkRef(token), viewer, format,
      dedupeKey({ viewerUserId: viewer, ipPrefix: prefix, uaSummary: summary }),
      prefix, code, summary, uaIsBot(userAgent), refresh === true
    ]
    const write = outsideRequest(() => query(RECORD_SQL, params)).catch((err) => logError('[share-views] record failed', err))
    try {
      waitUntil(write)
    } catch {
      // Outside Vercel waitUntil is not available. The write still runs.
    }
  } catch (err) {
    logError('[share-views] record failed', err)
  }
}
