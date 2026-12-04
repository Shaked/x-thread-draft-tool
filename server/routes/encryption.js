import { json } from '../http.js'
import { requireUser } from '../session.js'
import { userEncryptionStats } from '../encryption-stats.js'

/** GET /api/encryption: the signed-in account's own drafts, as counts (plain, sealed with the current key, sealed with an older key, with a plain backup) and the account's mode. */
async function ownStats({ request }) {
  const user = await requireUser(request)
  return json(await userEncryptionStats(user.uid))
}

export const encryptionRoutes = [{ method: 'GET', path: '/encryption', handler: ownStats }]
