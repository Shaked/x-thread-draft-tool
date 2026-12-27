-- Markers of one's own and the history of cleared marks (#1148, docs/plans/mark-kinds.md).
-- custom_mark_kinds: an account's own markers. body holds user text (the label and what the marker asks): the server seals it with the
-- user's key on write, like post text (field markKind of server/data-crypto.js). A removed marker keeps its row (removed_at), so the marks
-- that use it still read their label.
-- mark_history: a mark as it was when it was cleared, while the account has the flag mark_kinds on, for "Suggest markers". note is the
-- mark's note as it was stored (sealed for the same place: the user, the draft and the mark id). It goes with the user or the draft.
-- Additive and idempotent. Rollback: older code never reads these tables.
set local lock_timeout = '5s';

create table if not exists custom_mark_kinds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  body text not null,                          -- sealed JSON { label, ask, from }
  targets text[] not null default '{text}',    -- what it can mark: text, image, embed, post
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz
);
create index if not exists custom_mark_kinds_user_idx on custom_mark_kinds (user_id, position);

create table if not exists mark_history (
  id uuid primary key,                         -- the mark's id
  user_id uuid not null references users(id) on delete cascade,
  draft_id uuid not null references drafts(id) on delete cascade,
  kind text not null,
  target text not null default 'text',
  note text not null default '',
  created_at timestamptz not null,             -- when the mark was made
  resolved_at timestamptz not null default now()
);
create index if not exists mark_history_user_idx on mark_history (user_id, resolved_at desc);
