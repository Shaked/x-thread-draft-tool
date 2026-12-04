// The encrypt-existing-drafts job in the app (#771; the job is server/encrypt-job.js, #391). Master keys live only in the
// deployment (Vercel), so the job runs here, started by the admin from the Keys page, REST or MCP. One call is one bounded
// step: at most STEP_MAX_BATCH drafts, then counts and `work_left`; the admin repeats with `next_offset` until done.
// dry-run (default) and verify write nothing. apply and restore-plain need the admin's own login typed as confirm_login,
// checked inside a transaction that holds the admin's row, and count against ADMIN_LIMITS.encryptJob. Each of those calls
// writes one audit row (`encrypt_drafts`): started, then done or failed with counts. Answers, logs and audit rows hold
// counts only: never draft text, a key, an id of another user or backup content.
import { query, transaction } from '../db.js'
import { HttpError, json, readOptionalJson } from '../http.js'
import { BatchMismatch, DataCryptoError, JOB_MODES, STEP_MAX_BATCH, TABLES, UsageError, runStep } from '../encrypt-job.js'
import { recordAdminAction } from './audit.js'
import { ADMIN_LIMITS, withinAdminLimit } from './limits.js'

const ACTION = 'encrypt_drafts'
const WRITES = new Set(['apply', 'restore-plain'])
const db = { query, transaction }

const bad = (message) => new HttpError(400, message)
const wholeNumber = (value, name, min, max) => {
  if (!Number.isInteger(value) || value < min || value > max) throw bad(`${name} must be a whole number from ${min} to ${max}.`)
  return value
}

/** The checked body: `{ mode, batch, offset, confirm_login }`. `dry_run` and `restore_plain` are accepted for the dashed names. */
function readStepBody(body) {
  const mode = String(body?.mode ?? 'dry-run').replace('_', '-')
  if (!JOB_MODES.includes(mode)) throw bad(`mode must be one of: ${JOB_MODES.join(', ')}.`)
  const batch = body?.batch === undefined ? STEP_MAX_BATCH : wholeNumber(body.batch, 'batch', 1, STEP_MAX_BATCH)
  const offset = body?.offset === undefined ? 0 : wholeNumber(body.offset, 'offset', 0, Number.MAX_SAFE_INTEGER)
  if (WRITES.has(mode) && typeof body?.confirm_login !== 'string') throw bad(`${mode} needs confirm_login: your own login, typed exactly.`)
  return { mode, batch, offset, confirmLogin: body?.confirm_login }
}

/** Counts per table only: the numbers of the report, never anything else. */
const countsOf = (report) => Object.fromEntries(TABLES.map((table) => [table, report.tables[table]]))

/** What to log about a failed step: the database error code or the error class; never the message or a value. */
const errorKind = (error) => (/^[0-9A-Z]{5}$/.test(error?.code ?? '') ? `code ${error.code}` : `class ${/^\w{1,60}$/.test(error?.name ?? '') ? error.name : 'unknown'}`)

/** The answer of a job error: our own errors name a variable or a count, never a value. Anything else is hidden. */
function failure(error) {
  if (error instanceof UsageError) return { status: 409, message: error.message }
  if (error instanceof DataCryptoError) return { status: 503, message: error.message }
  if (error instanceof BatchMismatch) return { status: 500, message: error.message }
  // A batch rolls back on its own errors, but the counts are read after it commits: never promise that nothing was written.
  return { status: 500, message: 'A database statement failed. A batch that had already committed stays written: run verify (or a dry run) to see the counts.' }
}

/** apply and restore-plain: the typed login and the hourly limit, under the admin's row lock; then the started audit row. */
async function startWrite(admin, step) {
  const actor = { uid: admin.uid, gh: admin.gh, login: admin.login, surface: admin.surface }
  const started = await transaction(async (q) => {
    const { rows } = await q('select login from users where id = $1 for update', [admin.uid])
    // `failed` counts too: a failed step changes its own `started` row to `failed`, and must not give the slot back.
    if (!(await withinAdminLimit(q, admin.uid, ADMIN_LIMITS.encryptJob.actions, ADMIN_LIMITS.encryptJob.perHour, ['done', 'started', 'failed']))) {
      throw new HttpError(429, `Admin limit reached: at most ${ADMIN_LIMITS.encryptJob.perHour} of these actions per hour.`)
    }
    if (!rows[0] || rows[0].login !== step.confirmLogin) return null
    return recordAdminAction(q, { actor, action: ACTION, outcome: 'started', details: { mode: step.mode, batch: step.batch, offset: step.offset } })
  })
  if (started === null) throw bad('confirm_login does not match your login.')
  return { auditId: started, surface: admin.surface }
}

const finishAudit = (audit, outcome, details) =>
  query('update admin_audit set outcome = $2, details = $3::jsonb where id = $1', [audit.auditId, outcome, JSON.stringify({ ...details, surface: audit.surface })])

/** POST /admin/encryption/job and the admin_encrypt_drafts tool. */
export async function encryptDraftsStep({ admin, request }) {
  const step = readStepBody(await readOptionalJson(request))
  const audit = WRITES.has(step.mode) ? await startWrite(admin, step) : null
  const base = { mode: step.mode, batch: step.batch, offset: step.offset }
  let report
  try {
    report = await runStep(db, { mode: step.mode, batch: step.batch, offset: step.offset })
  } catch (error) {
    const { status, message } = failure(error)
    if (status === 500) console.error(`[admin] encrypt drafts ${step.mode} stopped: ${message} (${errorKind(error)})`)
    if (audit) await finishAudit(audit, 'failed', { ...base, failed: message })
    return json({ ...base, error: message }, status)
  }
  if (audit) {
    await finishAudit(audit, report.stopped ? 'failed' : 'done', {
      ...base,
      next_offset: report.next_offset,
      work_left: report.work_left,
      stopped: report.stopped,
      rolled_back_batches: report.rolled_back_batches,
      tables: countsOf(report)
    })
  }
  return json(report)
}
