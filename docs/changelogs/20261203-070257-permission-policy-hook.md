# Task sessions are stopped from risky commands

- Before a task session runs a command, a fixed check reads it and stops the ones the owner's never-list forbids.
- It stops deleting a branch, writing to another repository, printing a secret and starting a real janitor run.
- It uses no model and no network, and if its own rules cannot be read it stays silent instead of stopping work.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/729

## Technical details

`scripts/permission-policy-hook.mjs` is a PreToolUse hook for Bash, wired in `.claude/settings.json`. It reads the rules from the
machine-readable block in `docs/operations/permission-policy.md`, parses the command (quotes, substitutions, `bash -c`,
heredocs) and denies a never-list match. Each decision is one JSON line on stderr without the command text. `--dry-run` checks
one call. Tests: `tests/unit/permission-policy-hook.test.js` with `tests/unit/fixtures/permission-policy-cases.json`.
