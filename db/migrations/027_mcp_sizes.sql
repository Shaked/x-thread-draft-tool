-- MCP token sizes (#1045 Task 1). Additive and idempotent. Estimates only (server/mcp/token-estimate.js): no text, no id.
-- n_sized: how many of the n requests were measured. sum_in_tokens: what the assistant wrote (a tool's arguments).
-- sum_out_tokens: what it read (the text of the answer). Rows from before this migration have 0 in all three.
alter table metrics_hourly add column if not exists n_sized integer not null default 0;
alter table metrics_hourly add column if not exists sum_in_tokens bigint not null default 0;
alter table metrics_hourly add column if not exists sum_out_tokens bigint not null default 0;
alter table metrics_daily add column if not exists n_sized integer not null default 0;
alter table metrics_daily add column if not exists sum_in_tokens bigint not null default 0;
alter table metrics_daily add column if not exists sum_out_tokens bigint not null default 0;
