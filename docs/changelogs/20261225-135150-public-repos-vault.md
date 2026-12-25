# A smaller 1Password vault for this repository

- The automatic jobs now read their keys from a small vault that holds only what this public repository needs.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1105

## Technical details

- `.github/op-secret.sh` reads the vault `public-repos`.
- The secret `OP_SERVICE_ACCOUNT_TOKEN` of the environment `vault` must hold the token of the account `public-repos-read` before this merges.
- Items read today: `typesafe-ai-jev-shaked-github-actions`, `x-thread-draft-tool-DATABASE_URL_UNPOOLED`, `x-thread-draft-tool-DRAFT_MASTER_KEY_3-preview`.
