# The vault token is limited to main

- The two workflows that read keys from 1Password take the vault token from a GitHub environment that only the main branch can use.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1075
Screenshot: not needed, no page changed

## Technical details

Part of https://github.com/Shaked/shared-board/issues/1. `sync-secrets.yml` and `judge-examples.yml` run in the environment `vault` with `deployment: false`. The repository secret `OP_SERVICE_ACCOUNT_TOKEN` is deleted after the merge; the next run then proves that the environment has its own. Guide: `docs/operations/secrets.md`.
