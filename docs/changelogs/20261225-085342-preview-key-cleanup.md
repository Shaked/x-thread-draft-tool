# The one-time preview key clean-up is gone

- The preview site has its new key, so the step that removed the old one is no longer needed.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1092

## Technical details

Removes the step "Remove Preview's bad draft key" from `.github/workflows/sync-secrets.yml`. It ran once on 2026-12-25 (run
51758464982): `DRAFT_MASTER_KEY_3` was copied to Preview and the bad `DRAFT_MASTER_KEY_2` was removed.
