# Cloud coding sessions start with the owner's plugins

- Every new cloud coding session on this project installs the plugins of the owner's public plugin marketplace on its own, with no manual step.
- Setting the switch to off stops it; a local machine is not changed.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/968

## Technical details

- `scripts/cloud-plugins.sh` runs as a `SessionStart` hook (`startup|resume`, timeout 180 s) from `.claude/settings.json`. With `CLAUDE_CODE_REMOTE=true` it adds `Shaked/ai` (`shaked-plugins`) and runs `claude plugin install <name>@shaked-plugins --scope user` for each plugin not yet installed. Off with `XT_CLOUD_PLUGINS=off`. Always exits 0.
- Test: `tests/unit/cloud-plugins-hook.test.js` (fake `claude` on PATH, temp HOME).
- Docs: `docs/marketplace.md`, "Cloud sessions".
- Verified 2026-12-12: a new cloud session in each of two environments had the five plugins installed by the hook and their skills in its skill list at the first message. Not checked: the owner's iOS app, a resume after the container is reclaimed.
- Plugin names that are not plain (`^[a-z0-9][a-z0-9._-]*$`) are skipped; globbing is off (`set -f`); `node` runs under `timeout 10`.
- Multi-repo sessions and project threads load no repository hooks: https://code.claude.com/docs/en/cloud-environments
