set local lock_timeout = '5s';

create table if not exists mark_requests (
  request_id uuid primary key,
  draft_id uuid not null references drafts(id) on delete cascade
);

create index if not exists mark_requests_draft_idx on mark_requests (draft_id);
