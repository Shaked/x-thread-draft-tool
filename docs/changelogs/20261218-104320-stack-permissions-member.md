# Agent sessions skip prompts for read-only checks

- Agent sessions no longer ask before read-only checks, such as the lint, unit test and pre-commit runs.
- The app itself does not change.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/983

## Technical details
- `.claude/stack.json` lists the stack member `permissions`; `.claude/settings.json` enables `permissions@shaked-plugins`.
- `.claude/permissions.json` lists the only commands it may run without a prompt: `npm run lint`, `npm run test:unit`, `npm run precommit:checks`. It has no `sql` key.
- The hook never denies. It runs beside the never-list hook in `scripts/permission-policy-hook.mjs`, which is unchanged.
- `tests/unit/cloud-plugins-hook.test.js` pins the file: the member is enabled only while `.claude/permissions.json` exists with exactly those three commands.
