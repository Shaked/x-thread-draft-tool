import { goDetails } from '../../src/utils/goDetails.js'

const setupRoutes = new Set(['POST /bot-hooks', 'PATCH /bot-hooks/:hookId'])
const editRoutes = new Set(['PATCH /drafts/:id', 'PATCH /drafts/:id/posts/:postId'])
const goRoute = 'POST /drafts/:id/marks/go'
const result = (name, status, http_status, webhook_status = null) => ({ name, status, http_status, webhook_status })

function sendCode(store, http) {
  if (http >= 500) return 'server_error'
  if (store.goCode && Object.hasOwn(goDetails, store.goCode)) return store.goCode
  if (http === 404) return 'unavailable_target'
  if (http === 409) return 'stale_selection'
  if (http === 429) return 'rate_limited'
  if (http === 403) return 'disabled'
  return http >= 400 ? 'invalid' : 'reused'
}

export function operationOf(store, http) {
  if (store.caller !== 'web') return null
  const key = store.method + ' ' + store.route
  if (key === goRoute) return result('Go', sendCode(store, http), http, store.webhookStatus)
  if (setupRoutes.has(key)) {
    const code = http < 400 ? 'setup_saved' : http === 400 ? 'setup_invalid' : 'setup_error'
    return result('Bot settings', code, http)
  }
  if (http === 412 && editRoutes.has(key)) return result('Save draft', 'edit_conflict', http)
  return null
}

export function describeOperation(event) {
  const { at, name, status, attrs } = event
  return { at: new Date(at).toISOString(), ...result(name, status, attrs.http_status, attrs.webhook_status), detail: goDetails[status] }
}
