# One key stays in GitHub, on purpose

- All keys now come from 1Password, except the one that lets the tests open a protected preview. That one stays in GitHub, and the reason is written down.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1137

## Technical details

- `.github/shared-board.json` records the exception to the shared default `vault` (Shaked, 2026-12-25).
- `VERCEL_AUTOMATION_BYPASS_SECRET` is read by the smoke and image tests, which start on a deployment and run the deployed commit's own files.
