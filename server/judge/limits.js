// How often the outside judge may be asked (#1053): each call costs money, so a loop must not be able to run up a bill.
import { query } from '../db.js'
import { HttpError } from '../http.js'

const USER_CALLS_PER_DAY = 200
const APP_CALLS_PER_DAY = 2000

// The app's row is read first, under a lock, so a request refused because the app's day is full counts for nobody. Then each count goes
// up only while it stays within its limit, and the app's only after the user's did: a user who keeps asking past the limit cannot use up
// the day for everyone else.
const COUNT = `with today as (select (now() at time zone 'utc')::date as day),
  app_now as (select calls from judge_calls where user_id is null and day = (select day from today) for update),
  room as (select $2::int + coalesce((select calls from app_now), 0) <= $4::int as ok),
  mine as (insert into judge_calls as c (user_id, day, calls) select $1::uuid, day, $2::int from today where (select ok from room)
    on conflict (user_id, day) where user_id is not null do update set calls = c.calls + excluded.calls where c.calls + excluded.calls <= $3::int
    returning calls),
  app as (insert into judge_calls as c (user_id, day, calls) select null, day, $2::int from today where exists (select 1 from mine)
    on conflict (day) where user_id is null do update set calls = c.calls + excluded.calls where c.calls + excluded.calls <= $4::int
    returning calls)
  select (select ok from room) as room, exists (select 1 from mine) as mine, exists (select 1 from app) as app`

/** Counts `calls` requests of the user for today (UTC), or throws a 429. Call it before the requests are sent. */
export async function countJudgeCalls(userId, calls) {
  const { rows } = await query(COUNT, [userId, calls, USER_CALLS_PER_DAY, APP_CALLS_PER_DAY])
  const { room, mine, app } = rows[0]
  if (room && !mine) throw new HttpError(429, `Your limit of ${USER_CALLS_PER_DAY} judge calls a day is reached. It starts again at 00:00 UTC.`, 'judge_limit')
  // `app` alone is false only when others filled the day while its first row was being made, which no lock can cover.
  if (!room || !app) throw new HttpError(429, 'The app reached its limit of judge calls for today. It starts again at 00:00 UTC.', 'judge_limit')
}
