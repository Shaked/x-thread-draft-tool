// Sends each MCP tool call and tool list to PostHog, after the answer (docs/plans/front-end-monitoring.md, Task 4).
// The event is built from the fields below only: never arguments, answers, error messages, ids or who called.
import { randomUUID } from 'node:crypto'
import { MCP_FAMILIES } from './client-family.js'

const TIMEOUT_MS = 3000

// Written by scripts/build-info.mjs: the address in a production build, null in every other one, so tests that run after a build send nothing.
const loadAddress = () => import('../generated/posthog.js').then((mod) => mod.default).catch(() => null)

// The names that PostHog's guide for servers without its library gives; 'Error' is for a tool that answered with an error.
function errorType(store, status) {
  if (store.rateLimited || status === 429) return 'rate_limited'
  if (status >= 500) return 'internal'
  if (store.rpcError || status >= 400) return 'validation'
  return store.toolError ? 'Error' : null
}

// PostHog's guide asks for a UUIDv7, which starts with the time.
function uuidV7(now) {
  const time = Math.floor(now).toString(16).padStart(12, '0')
  return `${time.slice(0, 8)}-${time.slice(8)}-7${randomUUID().slice(15)}`
}

/** The PostHog event of one request, or null when it is not a call of a known tool or a tool list by an AI app. */
export function toolEventOf(store, status, ms, now = Date.now()) {
  if (!MCP_FAMILIES.includes(store.caller) || !store.tool || status === 202) return null // 202: a message without an id, which runs nothing
  const listed = store.rpc === 'tools/list'
  if (!listed && store.rpc !== 'tools/call') return null
  const failure = errorType(store, status)
  // One id per request, so PostHog cannot join two calls into a person or a visit.
  const session = `ses_${uuidV7(now)}`
  return {
    event: listed ? '$mcp_tools_list' : '$mcp_tool_call',
    uuid: uuidV7(now),
    distinct_id: session,
    timestamp: new Date(now - ms).toISOString(),
    options: { process_person_profile: false },
    properties: {
      $session_id: session,
      $geoip_disable: true,
      $mcp_source: 'posthog_mcp_analytics', // MCP Analytics ignores an event without this value.
      $mcp_server_name: 'x-thread-draft-tool',
      $mcp_client_name: store.caller.slice('mcp:'.length),
      ...(listed ? {} : { $mcp_tool_name: store.tool }),
      $mcp_duration_ms: Math.round(ms),
      $mcp_is_error: failure !== null,
      ...(failure ? { $mcp_error_type: failure } : {}),
      ...(store.tokens ? { estimated_input_tokens: store.tokens.in, estimated_output_tokens: store.tokens.out } : {})
    }
  }
}

/** Sends the event of one request, in production only. It never rejects. */
export async function reportToolCall(store, status, ms, { load = loadAddress, send = fetch } = {}) {
  const label = store.operation ? 'operation' : 'tool call'
  try {
    if (process.env.VERCEL_ENV !== 'production') return
    const event = store.operation ? {
      event: 'operation_result', uuid: uuidV7(Date.now()), distinct_id: randomUUID(),
      timestamp: new Date().toISOString(), options: { process_person_profile: false },
      properties: { ...store.operation, duration_ms: Math.round(ms), $geoip_disable: true }
    } : toolEventOf(store, status, ms)
    const address = event && (await load())
    if (!address) return
    const sentAt = new Date().toISOString()
    const response = await send(`${address.host}/i/v1/analytics/events`, {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${address.key}`,
        'content-type': 'application/json',
        'user-agent': 'x-thread-draft-tool/1.0',
        'posthog-sdk-info': 'x-thread-draft-tool/1.0',
        'posthog-request-id': randomUUID(),
        'posthog-attempt': '1',
        'posthog-request-timestamp': sentAt
      },
      body: JSON.stringify({ created_at: sentAt, batch: [event] })
    })
    if (!response.ok) console.warn(`[posthog] ${label} not sent: ${response.status}`)
  } catch {
    // Logged without the error, as in record.js. The answer is already sent.
    console.warn(`[posthog] ${label} not sent`)
  }
}
