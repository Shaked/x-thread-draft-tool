export const goDetails = Object.freeze({
  client_save: 'Draft not saved. Save before sending.',
  client_writes: 'Marks not saved. Review the unsaved changes.',
  client_snapshot: 'Could not verify the selection. Reload the draft before sending.',
  client_version: 'The draft changed. Review the latest version before sending.',
  client_marks: 'The marks changed. Review the selection before sending.',
  client_network: 'Delivery uncertain. Check status before sending again.',
  stale_marks: 'Marks changed. Review the latest marks before sending.',
  stale_tag: 'The marks revision changed in transit. Reload the editor and review the selection.',
  stale_draft: 'Draft changed. Review the latest version before sending.',
  stale_bot: 'Bot settings changed. Check the selected bot before sending.',
  stale_selection: 'Selection changed. Review the draft, marks and bot before sending.',
  unavailable_target: 'Draft, bot or mark unavailable. Review the selection again.',
  read_only: 'This draft is locked or published. Choose an editable draft.',
  duplicate: 'That request was already used. Check the previous delivery.',
  rate_limited: 'Send limit reached. Wait before trying again.',
  invalid_key: 'No webhook sent. Save the sender key again.',
  unavailable: 'No webhook sent. Check the bot settings and key storage.',
  rejected: 'The webhook rejected the send. Check the routine and URL.',
  rejected_key: 'The webhook refused access. Check the sender key and routine.',
  rejected_limit: 'The webhook reached its limit. Check the routine before retrying.',
  no_response: 'Delivery uncertain. Check the routine history before resending.',
  interrupted: 'Delivery uncertain. Check the routine history before resending.',
  sent: 'Webhook accepted. Check the routine for completed edits.',
  reused: 'Existing delivery returned. No new webhook sent.',
  disabled: 'Go is off for this account. Check Marks and Go in feature flags.',
  invalid: 'Invalid request. Review the selection before sending.',
  server_error: 'Delivery uncertain. Check the status before retrying.',
  setup_saved: 'Bot connection saved. No webhook sent.',
  setup_invalid: 'Bot settings rejected. Check the HTTPS URL, label and sender key.',
  setup_error: 'Could not save the bot. Check access and key storage.',
  edit_conflict: 'A newer draft version exists. Review it before saving.'
})

export function webhookOutcome({ status, error_code: code, http_status: http }) {
  if (status === 'sent') return 'sent'
  if (status === 'unknown') return code === 'interrupted' ? 'interrupted' : 'no_response'
  if (code === 'bot_changed') return 'stale_bot'
  if (code === 'invalid_key' || code === 'unavailable') return code
  if (http === 401 || http === 403) return 'rejected_key'
  return http === 429 ? 'rejected_limit' : 'rejected'
}
