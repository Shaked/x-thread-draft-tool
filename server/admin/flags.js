import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { recordAdminAction } from './audit.js'
import { roleOf } from './role.js'

// The feature flags (#483, #956, #975). Each has one audience and one on-value, stored once in `feature_flags`:
// none gives nobody the on-value, admin gives it to the admin accounts only, all gives it to every account. Everyone else gets the default,
// the first of `values`. A change of the value or of the audience writes one audit row each and needs no confirm token.
// `chooser` is the stack's contract (plugins/feature-flags): `admin` means only an admin sets the flag; `user` lets each account pick its own value.
export const AUDIENCES = ['none', 'admin', 'all']
export const FLAGS = [
  { name: 'look', chooser: 'admin', values: ['default', 'rare'], meaning: 'Colours, corner radius, shadows and motion. default is the purple look; rare is the Rare UI look (black, orange).' },
  { name: 'components', chooser: 'admin', values: ['default', 'rare'], meaning: 'default uses the app components; rare uses the real Rare UI components (theme choice, Delete draft, character count) and takes the colours of the look.' },
  { name: 'share_views', chooser: 'admin', values: ['off', 'on'], meaning: 'When on, each successful open of a share link records the time, country, a truncated IP prefix, a browser summary and the viewer\'s GitHub account if signed in. Only the owner of the draft sees the log.' },
  { name: 'encryption', chooser: 'admin', values: ['shadow', 'no', 'yes'], meaning: 'What the encrypt-existing-drafts job does with an account\'s old drafts. shadow: encrypted, with the plain copy kept side by side and checked on every run. no: the job skips the account\'s old drafts (they stay plain). yes: encrypted and the plain copy deleted, also when a draft is locked. New saves are always encrypted. An account the admin set by hand (admin_set_user_encryption) keeps its own value unless the audience is none.' },
  // header and mcp_write_card (#984) have no seeded row: a missing row reads as audience admin with the default.
  { name: 'header', chooser: 'admin', values: ['right', 'left'], meaning: 'Where the menu button sits in the top bar of signed-in pages. right: the logo and app name first, the menu button last, and the menu opens from that side. left: the menu button first, the menu opens from that side, and the app name is on two lines with a line of stitches under it.' },
  { name: 'marks', chooser: 'admin', values: ['off', 'on'], meaning: 'Mark mode in the editor: tap words to mark what the AI should fix, in five colours, with an optional note; AI apps read the marks with get_draft and clear them. off hides it and the marks routes answer 403.' },
  { name: 'mark_brush', chooser: 'admin', values: ['off', 'on'], meaning: 'Mark mode: swipe a finger or the mouse across words to mark them in one stroke, and remove one word from a mark in its dialog. Needs marks on. off keeps mark mode tap only.' },
  { name: 'mark_media', chooser: 'admin', values: ['off', 'on'], meaning: 'Mark mode shows each post\'s images and embedded post: tap one to mark it (remove it, a note, or make it a diagram), and Add request asks the AI for an image, an embedded post, one of your X posts or a diagram. Needs marks on. off keeps mark mode to the words.' },
  { name: 'mark_kinds', chooser: 'admin', values: ['off', 'on'], meaning: 'Markers of your own: a Markers page to add, change and remove mark kinds with your own name and request, and Suggest markers, where Jev reads the notes of your past marks and suggests markers to add. Cleared marks are kept for that scan. Needs marks on. off keeps the fixed kinds only.' },
  { name: 'slim_header', chooser: 'admin', values: ['off', 'on'], meaning: 'A shorter top bar in the editor. on: the save status sits in the bar, mark mode shows the title in the bar too, and its button back to editing says Edit. off keeps the taller header, where that button says Done.' },
  { name: 'writing_rules', chooser: 'admin', values: ['off', 'on'], meaning: 'Writing rules: each account keeps its own list of rules, and a draft can be checked against them. off hides it and its routes answer 403.' },
  // #984: the write tools of the MCP connector draw their thread card (every_write) or not (get_draft_only, the default: the assistant calls get_draft once after its last write).
  { name: 'mcp_write_card', chooser: 'admin', values: ['get_draft_only', 'every_write'], meaning: 'What the nine MCP write tools draw: create_draft, create_thread_from_text, update_draft, add_post, update_post, remove_post, move_post, remove_image and add_image_from_url. get_draft_only (default): no card; after its last write the assistant calls get_draft once, and that card shows the finished thread. every_write: each write draws the thread card, as before #984.' }
]

// A flag at audience all with one value for this many days is listed for removal (the stack's "remove a flag" rule).
const REMOVE_AFTER_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

const defaultOf = (flag) => flag.values[0]

/**
 * The stack's resolve() (plugins/feature-flags, references/resolver.md) in JavaScript: the value one account gets for one flag.
 * `audience` and `value` are the stored row; `isAdmin` is the account's role; `override` is the admin's value for this account;
 * `choice` is the account's own pick, used only by a flag with chooser user. The first step that decides wins, in this order.
 */
export function resolveFlag(flag, { audience, value }, { isAdmin = false, override, choice } = {}) {
  if (audience === 'none') return defaultOf(flag)
  const covered = audience === 'all' || (audience === 'admin' && isAdmin)
  if (flag.values.includes(override)) return override
  if (flag.chooser === 'user' && covered && (flag.choosable ?? flag.values).includes(choice)) return choice
  return covered ? value : defaultOf(flag)
}

/**
 * The stored row of every flag: `{ look: { audience, value, since }, ... }`. A missing row, or an unknown audience or value, reads as
 * audience admin with the default. `since` is when the row last changed (ISO time), or null for a flag with no row.
 */
async function loadFlagRows(run = query) {
  const { rows } = await run('select name, audience, value, updated_at from feature_flags')
  const stored = new Map(rows.map((row) => [row.name, row]))
  return Object.fromEntries(
    FLAGS.map((flag) => {
      const row = stored.get(flag.name)
      return [
        flag.name,
        {
          audience: AUDIENCES.includes(row?.audience) ? row.audience : 'admin',
          value: flag.values.includes(row?.value) ? row.value : defaultOf(flag),
          since: row ? new Date(row.updated_at).toISOString() : null
        }
      ]
    })
  )
}

/** `{ look: { audience, value }, ... }` for every flag: the rows of loadFlagRows without `since`. */
export async function loadFlagConfig(run = query) {
  const rows = await loadFlagRows(run)
  return Object.fromEntries(FLAGS.map((flag) => [flag.name, { audience: rows[flag.name].audience, value: rows[flag.name].value }]))
}

/**
 * True when a flag is listed for removal: audience all, chooser admin, and one value for REMOVE_AFTER_DAYS or more. `encryption` is never
 * listed, because an account can hold its own value of it, so one value is not known without reading the accounts. `now` is passed in by tests.
 */
export function isRemovable(flag, { audience, since }, now = Date.now()) {
  return audience === 'all' && flag.chooser === 'admin' && flag.name !== 'encryption' && Boolean(since) && now - Date.parse(since) >= REMOVE_AFTER_DAYS * DAY_MS
}

/**
 * The value of every flag for one account: `{ look, components, share_views, encryption, header, marks, mark_brush, mark_media, mark_kinds, slim_header, writing_rules, mcp_write_card }`. `githubId` decides who is an admin
 * (server/admin/role.js); `ownEncryption` is the value the admin set for this account (`users.ui_flags.encryption`), if any. That value
 * is an override for a normal account only: the admin always gets the flag's value.
 */
export function effectiveFlags(config, { githubId, ownEncryption } = {}) {
  const isAdmin = roleOf(githubId) === 'admin'
  return Object.fromEntries(
    FLAGS.map((flag) => [
      flag.name,
      resolveFlag(flag, config[flag.name], { isAdmin, override: flag.name === 'encryption' && !isAdmin ? ownEncryption : undefined })
    ])
  )
}

/** For each flag, whether its audience covers this account (none: nobody, admin: the admin accounts, all: everyone): `{ look: true, ... }`. */
export function coveredFlags(config, { githubId } = {}) {
  const admin = roleOf(githubId) === 'admin'
  return Object.fromEntries(FLAGS.map((flag) => [flag.name, config[flag.name].audience === 'all' || (config[flag.name].audience === 'admin' && admin)]))
}

/**
 * Every flag with its audience, on-value, the value this admin gets (`effective`), allowed values, default and meaning, and its
 * `chooser`, `since` (null without a row) and `removable` (isRemovable).
 */
const flagsView = (rows, admin, now = Date.now()) => {
  const mine = effectiveFlags(rows, { githubId: admin.gh })
  return FLAGS.map((flag) => ({
    name: flag.name,
    audience: rows[flag.name].audience,
    audiences: AUDIENCES,
    value: rows[flag.name].value,
    effective: mine[flag.name],
    values: flag.values,
    default: defaultOf(flag),
    meaning: flag.meaning,
    chooser: flag.chooser,
    since: rows[flag.name].since,
    removable: isRemovable(flag, rows[flag.name], now)
  }))
}

export async function listFlags({ admin }) {
  return json({ flags: flagsView(await loadFlagRows(), admin) })
}

/** POST /admin/flags with `{ name, value?, audience? }` (at least one of the two). One audit row per field that changes. */
export async function setFlag({ admin, request }) {
  const body = await readJson(request)
  const flag = FLAGS.find((f) => f.name === body?.name)
  if (!flag) throw new HttpError(400, `name must be one of: ${FLAGS.map((f) => f.name).join(', ')}.`)
  if (body.value === undefined && body.audience === undefined) throw new HttpError(400, `Give value (${flag.values.join(', ')}), audience (${AUDIENCES.join(', ')}) or both.`)
  if (body.value !== undefined && !flag.values.includes(body.value)) throw new HttpError(400, `value of ${flag.name} must be one of: ${flag.values.join(', ')}.`)
  if (body.audience !== undefined && !AUDIENCES.includes(body.audience)) throw new HttpError(400, `audience of ${flag.name} must be one of: ${AUDIENCES.join(', ')}.`)
  const actor = { uid: admin.uid, gh: admin.gh, login: admin.login, surface: admin.surface }
  const rows = await transaction(async (q) => {
    // Lock the row of this flag, so two changes of different fields of it (value and audience) cannot overwrite each other.
    await q('insert into feature_flags (name, audience, value) values ($1, $2, $3) on conflict (name) do nothing', [flag.name, 'admin', defaultOf(flag)])
    await q('select name from feature_flags where name = $1 for update', [flag.name])
    const before = (await loadFlagConfig(q))[flag.name]
    const audience = body.audience ?? before.audience
    const value = body.value ?? before.value
    await q(
      `insert into feature_flags (name, audience, value) values ($1, $2, $3)
       on conflict (name) do update set audience = excluded.audience, value = excluded.value, updated_at = now()`,
      [flag.name, audience, value]
    )
    if (body.value !== undefined) await recordAdminAction(q, { actor, action: 'set_flag', outcome: 'done', details: { flag: flag.name, from: before.value, to: value } })
    if (body.audience !== undefined) await recordAdminAction(q, { actor, action: 'set_flag_audience', outcome: 'done', details: { flag: flag.name, from: before.audience, to: audience } })
    return loadFlagRows(q)
  })
  return json({ flags: flagsView(rows, admin) })
}
