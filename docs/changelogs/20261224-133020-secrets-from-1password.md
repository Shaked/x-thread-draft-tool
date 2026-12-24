# App keys come from 1Password

- One run copies the app's keys from 1Password to Vercel, so nobody pastes them by hand.
- The scores of the quick rule judge read the same key.

Use: Run the workflow Sync secrets on GitHub.
Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1065

## Technical details

Part of #1053 (the key of Task 4.1): `.github/workflows/sync-secrets.yml`, `.github/op-secret.sh`, `judge-examples.yml`. Guide: `docs/operations/secrets.md`.
