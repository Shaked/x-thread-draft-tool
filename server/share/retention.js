// Retention of share-link views (E636 task S6). Rows whose last_seen_at is older than 30 days are deleted, in batches.
// Best effort: a failure is logged without any row data and never touches the share answer.
import { waitUntil } from '@vercel/functions'
import { query } from '../db.js'

export const VIEW_RETENTION_DAYS = 30
export const VIEW_DELETE_BATCH = 500
const RUN_EVERY_MS = 60 * 60 * 1000

let lastRun = 0

/**
 * Deletes at most `batch` view rows with last_seen_at strictly older than `days` days before `now`.
 * One parameterised statement; the age filter is part of the inner select, so it cannot run without it.
 * Returns the number of rows deleted. `now` is a parameter so tests can fix the clock.
 */
export async function deleteOldShareViews({ now = new Date(), days = VIEW_RETENTION_DAYS, batch = VIEW_DELETE_BATCH } = {}) {
  const { rowCount } = await query(
    `delete from share_link_views
      where id in (select id from share_link_views
                    where last_seen_at < $1::timestamptz - make_interval(days => $2::int)
                    order by last_seen_at
                    limit $3::int)`,
    [now.toISOString(), days, batch]
  )
  return rowCount
}

/** Starts one deletion batch after a share request, at most once an hour per server instance. Never throws. */
export function scheduleShareViewCleanup(nowMs = Date.now()) {
  if (nowMs - lastRun < RUN_EVERY_MS) return
  lastRun = nowMs
  const run = deleteOldShareViews().catch(() => {
    console.error('[share-views] retention cleanup failed')
  })
  try {
    waitUntil(run)
  } catch {
    // Outside Vercel waitUntil is not available; the batch still runs.
  }
}

/** Test helper: lets the next call to scheduleShareViewCleanup run. */
export function resetShareViewCleanupClock() {
  lastRun = 0
}
