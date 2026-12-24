-- Writing rules (#1053 Task 1): a user's own rules, and the answers each judge gave to the question rules for one draft.
-- body holds user text: the server seals it with the user's key on write, like post text (fields ruleBody and ruleVerdict of
-- server/data-crypto.js). A rule that was never changed from its default has no row (src/utils/writingRules/defaults.js).
-- Additive and idempotent. Rollback: older code never reads these tables.
set local lock_timeout = '5s';

create table if not exists writing_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  default_key text,                        -- set on a default rule the user changed; its public id is default:<key>
  enabled boolean not null default true,
  body text not null,                      -- sealed JSON: the other fields of the rule format (src/utils/writingRules/format.js)
  version integer not null default 1,      -- goes up on every change
  test_result jsonb,                       -- one entry per judge, by its name: counts and the rule version tested; no user text
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, default_key)
);
create index if not exists writing_rules_user_idx on writing_rules (user_id, position);

create table if not exists draft_rule_verdicts (
  draft_id uuid not null references drafts(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  rule_ref text not null,                  -- the rule id, or default:<key>
  judge text not null,                     -- who answered: 'jev' (called by our server) or the client family of the AI app (server/metrics/client-family.js)
  rule_version integer not null,
  body text not null,                      -- sealed JSON: result, failures, a digest of what was judged
  created_at timestamptz not null default now(),
  primary key (draft_id, rule_ref, judge)
);
create index if not exists draft_rule_verdicts_user_idx on draft_rule_verdicts (user_id);
