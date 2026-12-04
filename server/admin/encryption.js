// Admin side of encryption at rest (#764): counts for every account, and the `encryption` flag of another account.
// Answers hold counts, logins and the mode only: never draft text, a key or a plain backup.
import { transaction } from '../db.js'
import { HttpError, json, readJson } from '../http.js'
import { ENCRYPTION_MODES, adminEncryptionStats } from '../encryption-stats.js'
import { recordAdminAction } from './audit.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const modeOf = (flags) => (ENCRYPTION_MODES.includes(flags?.encryption) ? flags.encryption : 'shadow')

export const encryptionStats = async () => json(await adminEncryptionStats())

/** POST /admin/users/:id/encryption with `{ value }`: sets that account's flag. One transaction, one audit row (`set_user_encryption`). */
export async function setUserEncryption({ admin, request, params }) {
  if (!UUID.test(params.id)) throw new HttpError(404, 'User not found')
  const body = await readJson(request)
  if (!ENCRYPTION_MODES.includes(body?.value)) throw new HttpError(400, `value must be one of: ${ENCRYPTION_MODES.join(', ')}.`)
  const actor = { uid: admin.uid, gh: admin.gh, login: admin.login, surface: admin.surface }
  const result = await transaction(async (q) => {
    const { rows } = await q('select id, github_id, login, ui_flags from users where id = $1 for update', [params.id])
    const user = rows[0]
    if (!user) return null
    const from = modeOf(user.ui_flags)
    await q('update users set ui_flags = $2::jsonb where id = $1', [user.id, JSON.stringify({ ...user.ui_flags, encryption: body.value })])
    await recordAdminAction(q, {
      actor,
      action: 'set_user_encryption',
      outcome: 'done',
      target: { id: user.id, github_id: user.github_id, login: user.login },
      details: { flag: 'encryption', from, to: body.value }
    })
    return { id: user.id, login: user.login, mode: body.value, changed: from !== body.value }
  })
  if (!result) throw new HttpError(404, 'User not found')
  return json({ user: result })
}
