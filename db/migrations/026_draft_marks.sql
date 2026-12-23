-- Draft marks (docs/plans/draft-marks.md Task 1): words the owner marked for the AI to fix, with a kind and a note.
-- quote and note hold draft text: the server seals them with the user's key on write, like post text (server/routes/marks.js).
-- They are draft columns for the leak scan and go with the draft (on delete cascade). No revision, no version: a mark write
-- never touches the drafts row. Additive and idempotent. Rollback: older code never reads this table.
set local lock_timeout = '5s';

create table if not exists draft_marks (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references drafts(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  post_id text not null,
  kind text not null,                      -- one of src/utils/markKinds.js; checked in the route, not here, so a new kind needs no migration
  start_at integer not null check (start_at >= 0),
  end_at integer not null check (end_at > start_at and end_at - start_at <= 1000),
  quote text not null,                     -- sealed (xenc1:...) when sealing is on; the text of the post at [start_at, end_at)
  note text not null default '',           -- sealed when not empty and sealing is on
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists draft_marks_draft_idx on draft_marks (draft_id);
