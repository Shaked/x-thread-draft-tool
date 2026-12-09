import { query, transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { recordAdminAction } from './audit.js'
import { roleOf } from './role.js'

// The feature flags (#483, #956). Each has one audience and one on-value, stored once in `feature_flags`:
// none gives nobody the on-value, admin gives it to the admin accounts only, all gives it to every account. Everyone else gets the default,
// the first of `values`. A change of the value or of the audience writes one audit row each and needs no confirm token.
export const AUDIENCES = ['none', 'admin', 'all']
export const FLAGS = [
  { name: 'look', values: ['default', 'rare'], meaning: 'Colours, corner radius, shadows and motion. default is the purple look; rare is the Rare UI look (black, orange).' },
  { name: 'components', values: ['default', 'rare'], meaning: 'default uses the app components; rare uses the real Rare UI components (theme choice, Delete draft, character count) and takes the colours of the look.' },
  { name: 'share_views', values: ['off', 'on'], meaning: 'When on, each successful open of a share link records the time, country, a truncated IP prefix, a browser summary and the viewer\'s GitHub account if signed in. Only the owner of the draft sees the log.' },
  { name: 'encryption', values: ['shadow', 'no', 'yes'], meaning: 'What the encrypt-existing-drafts job does with an account\'s old drafts. shadow: encrypted, with the plain copy kept side by side and checked on every run. no: the job skips the account\'s old drafts (they stay plain). yes: encrypted and the plain copy deleted, also when a draft is locked. New saves are always encrypted. An account the admin set by hand (admin_set_user_encryption) keeps its own value unless the audience is none.' },
  // Added last: `encryption` is read by its place in this list below. No row is seeded: a missing row reads as audience admin with `right`.
  { name: 'header', values: ['right', 'left'], meaning: 'Where the menu button sits in the top bar of signed-in pages. right: the logo and app name first, the menu button last, and the menu opens from that side. left: the menu button first, the menu opens from that side, and the app name is on two lines with a line of stitches under it.' }
]

const defaultOf = (flag) => flag.values[0]

/** `{ look: { audience, value }, ... }` for every flag. A missing row, or an unknown audience or value, reads as audience admin with the default. */
export async function loadFlagConfig(run = query) {
  const { rows } = await run('select name, audience, value from feature_flags')
  const stored = new Map(rows.map((row) => [row.name, row]))
  return Object.fromEntries(
    FLAGS.map((flag) => {
      const row = stored.get(flag.name)
      return [flag.name, { audience: AUDIENCES.includes(row?.audience) ? row.audience : 'admin', value: flag.values.includes(row?.value) ? row.value : defaultOf(flag) }]
    })
  )
}

/**
 * The value of every flag for one account: `{ look, components, share_views, encryption, header }`. `githubId` decides who is an admin
 * (server/admin/role.js); `ownEncryption` is the value the admin set for this account (`users.ui_flags.encryption`), if any.
 */
export function effectiveFlags(config, { githubId, ownEncryption } = {}) {
  const admin = roleOf(githubId) === 'admin'
  const result = {}
  for (const flag of FLAGS) {
    const { audience, value } = config[flag.name]
    result[flag.name] = audience === 'all' || (audience === 'admin' && admin) ? value : defaultOf(flag)
  }
  const { audience, value } = config.encryption
  if (audience === 'none') result.encryption = defaultOf(FLAGS[3])
  else if (admin) result.encryption = value
  else if (FLAGS[3].values.includes(ownEncryption)) result.encryption = ownEncryption
  else result.encryption = audience === 'all' ? value : defaultOf(FLAGS[3])
  return result
}

/** For each flag, whether its audience covers this account (none: nobody, admin: the admin accounts, all: everyone): `{ look: true, ... }`. */
export function coveredFlags(config, { githubId } = {}) {
  const admin = roleOf(githubId) === 'admin'
  return Object.fromEntries(FLAGS.map((flag) => [flag.name, config[flag.name].audience === 'all' || (config[flag.name].audience === 'admin' && admin)]))
}

/** Every flag with its audience, on-value, the value this admin gets (`effective`), allowed values, default and meaning. */
const flagsView = (config, admin) => {
  const mine = effectiveFlags(config, { githubId: admin.gh })
  return FLAGS.map((flag) => ({
    name: flag.name,
    audience: config[flag.name].audience,
    audiences: AUDIENCES,
    value: config[flag.name].value,
    effective: mine[flag.name],
    values: flag.values,
    default: defaultOf(flag),
    meaning: flag.meaning
  }))
}

export async function listFlags({ admin }) {
  return json({ flags: flagsView(await loadFlagConfig(), admin) })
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
  const config = await transaction(async (q) => {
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
    return loadFlagConfig(q)
  })
  return json({ flags: flagsView(config, admin) })
}
