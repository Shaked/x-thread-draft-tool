// How often the outside judge may be asked (#1053): each call costs money, so a loop must not be able to run up a bill.
import { query } from '../db.js'
import { HttpError } from '../http.js'

const USER_CALLS_PER_DAY = 200
const APP_CALLS_PER_DAY = 2000

// Each count goes up only while it stays within its limit, and the app's only after the user's did: a user who keeps asking
// past the limit cannot use up the day for everyone else.
const COUNT = `with today as (select (now() at time zone 'utc')::date as day),
  mine as (insert into judge_calls as c (user_id, day, calls) select $1::uuid, day, $2::int from today
    on conflict (user_id, day) where user_id is not null do update set calls = c.calls + excluded.calls where c.calls + excluded.calls <= $3::int
    returning calls),
  app as (insert into judge_calls as c (user_id, day, calls) select null, day, $2::int from today where exists (select 1 from mine)
    on conflict (day) where user_id is null do update set calls = c.calls + excluded.calls where c.calls + excluded.calls <= $4::int
    returning calls)
  select exists (select 1 from mine) as mine, exists (select 1 from app) as app`

/** Counts `calls` requests of the user for today (UTC), or throws a 429. Call it before the requests are sent. */
export async function countJudgeCalls(userId, calls) {
  const { rows } = await query(COUNT, [userId, calls, USER_CALLS_PER_DAY, APP_CALLS_PER_DAY])
  if (!rows[0].mine) throw new HttpError(429, `Your limit of ${USER_CALLS_PER_DAY} judge calls a day is reached. It starts again at 00:00 UTC.`, 'judge_limit')
  if (!rows[0].app) throw new HttpError(429, 'The app reached its limit of judge calls for today. It starts again at 00:00 UTC.', 'judge_limit')
}
