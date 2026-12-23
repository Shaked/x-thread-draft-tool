# Agent sessions skip prompts for read-only checks

- Agent sessions no longer ask before plain read-only checks, such as reading a file or looking up a GitHub item.
- Read-only database queries (one SELECT, EXPLAIN or SHOW) also run without a prompt.
- The app itself does not change.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/983

## Technical details
- `.claude/stack.json` lists the stack member `permissions`; `.claude/settings.json` enables `permissions@shaked-plugins`.
- `.claude/permissions.json` lists no extra commands (`"commands": []`) and maps the two SQL tools (`run_sql` from the Neon connector and `mcp__Neon__run_sql`) to `"sql"`. The hook allows exactly one SELECT, EXPLAIN or SHOW through them, and only when every other input is a plain value.
- The hook never denies. It runs beside the never-list hook in `scripts/permission-policy-hook.mjs`, which is unchanged.
- `tests/unit/cloud-plugins-hook.test.js` pins the file: the member is enabled only while `.claude/permissions.json` exists with exactly `"commands": []` and the `sql` entry above.
