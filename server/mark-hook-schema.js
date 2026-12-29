const uuid = { type: 'string', format: 'uuid' }
const timestamp = { type: 'string', format: 'date-time' }
const path = name => ({ in: 'path', name, required: true, schema: uuid })
const object = properties => ({ type: 'object', properties })
const array = items => ({ type: 'array', items })
const content = schema => ({ 'application/json': { schema } })
const editable = {
  label: { type: 'string', minLength: 1, maxLength: 40 },
  url: { type: 'string', format: 'uri', description: 'HTTPS Grok Bot webhook under api2.cursor.sh/automations/webhook/. Changing this requires a new sender key.' },
  is_default: { type: 'boolean' }
}
const write = { ...editable, sender_key: { type: 'string', writeOnly: true, minLength: 1, maxLength: 4096 } }
const hook = object({ ...editable, id: uuid, updated_at: timestamp })
const markIds = { ...array(uuid), minItems: 1, maxItems: 100, uniqueItems: true }
const send = {
  bot_hook_id: uuid, request_id: uuid, version: { type: 'integer' }, mark_ids: markIds,
  marks_etag: { type: 'string', description: 'Exact marks_etag from the GET marks response body.' }, hook_updated_at: timestamp,
  resend_of: { ...uuid, description: 'Only after explicit confirmation of an uncertain delivery.' }
}
const delivery = object({
  id: uuid, draft_id: uuid, bot_hook_id: { ...uuid, type: ['string', 'null'] }, request_id: uuid,
  bot_label: editable.label, version: send.version, mark_ids: markIds, created_at: timestamp,
  status: { type: 'string', enum: ['pending', 'sent', 'failed', 'unknown'], description: 'Sent means accepted. It does not indicate completed edits.' },
  finished_at: { ...timestamp, type: ['string', 'null'] }, http_status: { type: ['integer', 'null'] }, error_code: { type: ['string', 'null'] }
})

function operation(summary, response, parameters = [], properties, required, status = 200) {
  return {
    summary, security: [{ cookieAuth: [] }], parameters,
    ...(properties && { requestBody: { required: true, content: content({ ...object(properties), ...(required && { required }) }) } }),
    responses: {
      [status]: { description: 'OK', content: content(object(response)) },
      400: { description: 'Invalid request' }, 401: { description: 'Sign in required' },
      403: { description: 'Requires a browser session, permission and enabled feature' },
      404: { description: 'Resource not found' },
      ...(properties && { 503: { description: 'Encryption unavailable' } })
    }
  }
}

const go = operation('Send selected open marks to one bot. Replay the same request ID with identical input to recover a response.',
  { delivery }, [path('id')], send, Object.keys(send).filter(field => field !== 'resend_of'))
go.responses[409] = { description: 'Review the changed draft, marks, bot or request.' }
go.responses[429] = { description: 'Account send limit reached.', headers: { 'Retry-After': { schema: { type: 'integer' } } } }

export const markHookPaths = {
  '/bot-hooks': {
    get: operation('List saved bots even when sending is off.', { hooks: array(hook) }),
    post: operation('Save a bot. The first bot becomes the default.', { hook }, [], write, ['url', 'label', 'sender_key'], 201)
  },
  '/bot-hooks/{hookId}': {
    patch: operation('Edit a saved bot or replace the key.', { hook }, [path('hookId')], write),
    delete: operation('Remove a bot even when sending is off.', { removed: uuid }, [path('hookId')])
  },
  '/drafts/{id}/marks/go': { post: go },
  '/drafts/{id}/marks/deliveries': {
    get: operation('Read recent delivery status for an editable draft.', { deliveries: array(delivery) },
      [path('id'), { in: 'query', name: 'request_id', schema: uuid }])
  }
}
