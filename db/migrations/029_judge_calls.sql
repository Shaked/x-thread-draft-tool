-- Limits of the outside judge (#1053 Task 4.1, server/judge/limits.js). Additive and idempotent. Counts only: no text.
-- One row per user and UTC day, and one row per day with no user for the whole app.
-- Rows older than eight days are deleted by cleanupExpired (server/oauth/tokens.js).
create table if not exists judge_calls (
  user_id uuid references users(id) on delete cascade,
  day date not null,
  calls integer not null
);
create unique index if not exists judge_calls_user_day on judge_calls (user_id, day) where user_id is not null;
create unique index if not exists judge_calls_app_day on judge_calls (day) where user_id is null;
