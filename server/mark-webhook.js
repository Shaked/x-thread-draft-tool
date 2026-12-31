import { readValues } from './data-keys.js'
import { looksSealed } from './data-crypto.js'
import { HttpError } from './http.js'

export const senderLocation = (userId, postId) => ({ userId, draftId: '', postId, field: 'botSenderKey' })
export const validSender = key => typeof key === 'string' && /^[!-~]{1,4096}$/.test(key)

export function checkDestination(url) {
  if (typeof url !== 'string' || !/^https:\/\/api2\.cursor\.sh\/automations\/webhook\/[a-zA-Z0-9_-]{1,256}$/.test(url)) {
    throw new HttpError(400, 'Enter the HTTPS webhook URL from the Grok Bot routine.')
  }
}

export async function sendWebhook(session, hook, delivery) {
  const { draft_id, version, mark_ids, marks, bot_label } = delivery
  let key
  try {
    checkDestination(hook.url)
    if (!looksSealed(hook.sender_key)) return { status: 'failed', error: 'invalid_key' }
    const [opened] = await readValues(session, [[hook.sender_key, senderLocation(session.uid, hook.id)]])
    if (!validSender(opened) || opened === hook.sender_key) return { status: 'failed', error: 'invalid_key' }
    key = opened
  } catch {
    return { status: 'failed', error: 'unavailable' }
  }
  try {
    const response = await fetch(hook.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ draft_id, version, mark_ids, marks, bot_label })
    })
    response.body?.cancel().catch(() => {})
    return response.status === 200
      ? { status: 'sent', http: 200 }
      : { status: 'failed', http: response.status, error: 'rejected' }
  } catch {
    return { status: 'unknown', error: 'no_response' }
  }
}
