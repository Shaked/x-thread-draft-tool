// @vitest-environment node
// Share-link views, table and helpers (E636 task S1, #669). Fake users alice and bob, fake IPs from 203.0.113.0/24.
import { createHash } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { dedupeKey, ipPrefix, linkRef, uaIsBot, uaSummary } from '../../server/share/views.js'
import { setupTestDb } from './helpers/db.js'

let db
let alice
let bob
let draft

beforeAll(async () => {
  db = await setupTestDb()
})

beforeEach(async () => {
  await db.reset()
  alice = await db.insertUser({ github_id: 2001, login: 'alice' })
  bob = await db.insertUser({ github_id: 2002, login: 'bob' })
  draft = await db.insertDraft(alice.id)
})

const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

// One view row. Only the columns the table has: no token, no text, no raw IP, no raw user agent.
async function insertView(draftId, { owner, viewer = null, ref = 'a1b2c3d4e5f60718', ip = '203.0.113.0/24', ua = 'Chrome on Windows, desktop' } = {}) {
  const { rows } = await db.pg.query(
    `insert into share_link_views (draft_id, owner_id, link_ref, viewer_user_id, format, ip_prefix, country, ua_summary, dedupe_key)
     values ($1, $2, $3, $4, 'html', $5, 'IL', $6, $7) returning id`,
    [draftId, owner, ref, viewer, ip, ua, dedupeKey({ viewerUserId: viewer, ipPrefix: ip, uaSummary: ua })]
  )
  return rows[0].id
}

const countViews = async () => Number((await db.pg.query('select count(*)::int as n from share_link_views')).rows[0].n)

describe('ipPrefix', () => {
  it('cuts an IPv4 address to its /24, and an IPv4-mapped IPv6 address the same way', () => {
    expect(ipPrefix('203.0.113.77')).toBe('203.0.113.0/24')
    expect(ipPrefix(' 203.0.113.1 ')).toBe('203.0.113.0/24')
    expect(ipPrefix('::ffff:203.0.113.77')).toBe('203.0.113.0/24')
  })

  it('cuts an IPv6 address to its /48, in lower case with no leading zeros, whatever the form written', () => {
    expect(ipPrefix('2001:db8:abcd:12:0:0:0:1')).toBe('2001:db8:abcd::/48')
    expect(ipPrefix('2001:DB8:ABCD:0012::1')).toBe('2001:db8:abcd::/48')
    expect(ipPrefix('2001:0db8:0001::1')).toBe('2001:db8:1::/48')
    expect(ipPrefix('2001:db8::1')).toBe('2001:db8:0::/48')
  })

  it('gives null for the loopback address and for the hex form of an IPv4-mapped address', () => {
    expect(ipPrefix('::1')).toBeNull()
    expect(ipPrefix('::ffff:cb00:7105')).toBeNull()
    expect(ipPrefix('::ffff:203.0.113.77')).toBe('203.0.113.0/24')
  })

  it('gives null for garbage, a bad octet, a zone id, a doubled gap, and text that is not an address', () => {
    for (const bad of [null, undefined, 42, {}, '', '   ', '203.0.113', '203.0.113.256', '203.0.113.1.5', '203.0.113.1/24', 'fe80::1%eth0', '2001:db8::1::2', ':::', 'not an ip', 'הכתובת 203.0.113.1']) {
      expect(ipPrefix(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('uaSummary and uaIsBot', () => {
  it('summarises a browser, its OS and phone, tablet or desktop', () => {
    expect(uaSummary(CHROME_WINDOWS)).toBe('Chrome on Windows, desktop')
    expect(uaSummary('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1')).toBe('Safari on iOS, phone')
    expect(uaSummary('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36')).toBe('Chrome on Android, phone')
    expect(uaSummary('Mozilla/5.0 (Linux; Android 14; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36')).toBe('Chrome on Android, tablet')
    expect(uaSummary('Mozilla/5.0 (X11; Linux x86_64; rv:126.0) Gecko/20100101 Firefox/126.0')).toBe('Firefox on Linux, desktop')
    expect(uaSummary('Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1')).toBe('Safari on iOS, tablet')
  })

  it('names robots and AI apps as such, and marks them as bots', () => {
    const chatgpt = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)'
    const claude = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)'
    const google = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/124.0.0.0 Safari/537.36'
    expect(uaSummary(chatgpt)).toBe('ChatGPT-User, AI app')
    expect(uaSummary(claude)).toBe('Claude-User, AI app')
    expect(uaSummary(google)).toBe('Googlebot, bot')
    expect([uaIsBot(chatgpt), uaIsBot(claude), uaIsBot(google), uaIsBot(CHROME_WINDOWS)]).toEqual([true, true, true, false])
  })

  it('does not take a phone model with bot in its name for a robot, and still names a bot whose name ends in Bot', () => {
    const cubot = 'Mozilla/5.0 (Linux; Android 12; CUBOT X20 Build/SP1A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
    expect(uaSummary(cubot)).toBe('Chrome on Android, phone')
    expect(uaIsBot(cubot)).toBe(false)
    const yandex = 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)'
    expect(uaSummary(yandex)).toBe('Other bot, bot')
    expect(uaIsBot(yandex)).toBe(true)
  })

  it('reads Hebrew junk and hostile input as an unknown browser, with no Hebrew and no raw text in the summary', () => {
    const junk = 'דפדפן ישן ‏מערכת לא ידועה 🙂 <script>alert(1)</script>'
    expect(uaSummary(junk)).toBe('Other browser on Other OS, unknown')
    expect(uaIsBot(junk)).toBe(false)
    expect(uaSummary('A'.repeat(5000))).toBe('Other browser on Other OS, unknown')
  })

  it('gives null for no user agent, and never more than 80 characters', () => {
    for (const none of [null, undefined, '', '   ', 7]) expect(uaSummary(none)).toBeNull()
    for (const ua of [CHROME_WINDOWS, 'Googlebot', 'x', 'ChatGPT-User/1.0']) expect(uaSummary(ua).length).toBeLessThanOrEqual(80)
  })
})

describe('linkRef and dedupeKey', () => {
  it('gives the first 16 hex characters of the SHA-256 of the token, and never the token', () => {
    const token = 'tok_example_share_token'
    const ref = linkRef(token)
    expect(ref).toBe(createHash('sha256').update(token).digest('hex').slice(0, 16))
    expect(ref).toMatch(/^[0-9a-f]{16}$/)
    expect(ref).not.toContain(token)
    expect([linkRef(''), linkRef(undefined), linkRef(42)]).toEqual([null, null, null])
  })

  it('keys a signed-in viewer by account, and an anonymous view by IP prefix with user agent summary', () => {
    expect(dedupeKey({ viewerUserId: bob.id, ipPrefix: '203.0.113.0/24', uaSummary: 'Chrome on Windows, desktop' })).toBe(`user:${bob.id}`)
    const anon = dedupeKey({ ipPrefix: '203.0.113.0/24', uaSummary: 'Chrome on Windows, desktop' })
    expect(anon).toBe('anon:203.0.113.0/24|Chrome on Windows, desktop')
    expect(dedupeKey({ ipPrefix: '203.0.113.0/24', uaSummary: 'Chrome on Windows, desktop' })).toBe(anon)
    expect(dedupeKey({ ipPrefix: '203.0.114.0/24', uaSummary: 'Chrome on Windows, desktop' })).not.toBe(anon)
  })
})

describe('the table', () => {
  it('has exactly the agreed columns, so no token, text, raw IP or raw user agent can be stored', async () => {
    const { rows } = await db.pg.query(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'share_link_views' order by ordinal_position`
    )
    expect(rows.map((row) => row.column_name)).toEqual([
      'id', 'draft_id', 'owner_id', 'link_ref', 'viewer_user_id', 'format', 'first_seen_at', 'last_seen_at', 'views',
      'ip_prefix', 'country', 'ua_summary', 'is_bot', 'dedupe_key'
    ])
  })

  it('has the owner index, on owner, draft and last seen newest first', async () => {
    const { rows } = await db.pg.query(`select indexdef from pg_indexes where tablename = 'share_link_views' and indexname = 'share_link_views_owner_idx'`)
    expect(rows).toHaveLength(1)
    expect(rows[0].indexdef).toContain('(owner_id, draft_id, last_seen_at DESC)')
  })

  it('refuses a raw IP, a bad country, a long summary, a bad reference and a bad format', async () => {
    const attempt = (overrides) => db.pg.query(
      `insert into share_link_views (draft_id, owner_id, link_ref, format, ip_prefix, country, ua_summary, dedupe_key)
       values ($1, $2, $3, $4, $5, $6, $7, 'k')`,
      [draft.id, alice.id, overrides.ref ?? 'a1b2c3d4e5f60718', overrides.format ?? 'html', overrides.ip ?? '203.0.113.0/24', overrides.country ?? 'IL', overrides.ua ?? 'Chrome on Windows, desktop']
    )
    await expect(attempt({ ip: '203.0.113.7' })).rejects.toThrow()
    await expect(attempt({ ip: '203.0.113.77/24' })).rejects.toThrow()
    await expect(attempt({ country: 'il' })).rejects.toThrow()
    await expect(attempt({ ua: 'A'.repeat(81) })).rejects.toThrow()
    await expect(attempt({ ref: 'short' })).rejects.toThrow()
    await expect(attempt({ format: 'pdf' })).rejects.toThrow()
    await expect(attempt({})).resolves.toBeDefined()
  })
})

describe('cascades', () => {
  it('a draft delete removes the views of that draft and keeps the others', async () => {
    const other = await db.insertDraft(alice.id, { title: 'Other' })
    await insertView(draft.id, { owner: alice.id })
    await insertView(other.id, { owner: alice.id })
    await db.pg.query('delete from drafts where id = $1', [draft.id])
    const { rows } = await db.pg.query('select draft_id from share_link_views')
    expect(rows.map((row) => row.draft_id)).toEqual([other.id])
  })

  it('an owner delete removes their drafts, the views of them, and the views they made on others', async () => {
    const bobDraft = await db.insertDraft(bob.id, { title: 'Bob' })
    await insertView(draft.id, { owner: alice.id, viewer: bob.id })
    await insertView(bobDraft.id, { owner: bob.id, viewer: alice.id })
    await insertView(bobDraft.id, { owner: bob.id })
    await db.pg.query('delete from users where id = $1', [alice.id])
    const { rows } = await db.pg.query('select owner_id from share_link_views')
    expect(rows.map((row) => row.owner_id)).toEqual([bob.id])
    expect(await countViews()).toBe(1)
  })

  it('a viewer delete removes the views they made and keeps the owner and the other viewers', async () => {
    const carol = await db.insertUser({ github_id: 2003, login: 'carol' })
    await insertView(draft.id, { owner: alice.id, viewer: bob.id })
    await insertView(draft.id, { owner: alice.id, viewer: carol.id, ref: 'ffffffffffffffff' })
    await insertView(draft.id, { owner: alice.id, ref: '0000000000000000' })
    await db.pg.query('delete from users where id = $1', [bob.id])
    const { rows } = await db.pg.query('select viewer_user_id from share_link_views order by link_ref')
    expect(rows.map((row) => row.viewer_user_id)).toEqual([null, carol.id])
    expect(await countViews()).toBe(2)
  })
})
