-- The preset of writing rules a draft is checked with (#1053 Task 12): the id of an entry in the user's list of presets, which is the
-- row of writing_rules with default_key '@presets' (server/routes/writing-rules.js). Null: the default preset. No user text.
-- Additive and idempotent. Rollback: older code never reads the column, and skips the '@presets' row.
set local lock_timeout = '5s';

alter table drafts add column if not exists rules_preset uuid;
