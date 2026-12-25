# A smaller 1Password vault for this repository

- The jobs that need a key now read their keys from a small vault that holds only what this public repository needs.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1105

## Technical details

- `.github/op-secret.sh` reads the vault `public-repos`.
- The four jobs use the environment `vault-public`, whose secret `OP_SERVICE_ACCOUNT_TOKEN` is the token of the account `public-repos-read`.
- `.github/op-secret.sh` stops when the token opens any vault other than `public-repos`.
- Items read today: `typesafe-ai-jev-shaked-github-actions`, `x-thread-draft-tool-DATABASE_URL_UNPOOLED`, `x-thread-draft-tool-DRAFT_MASTER_KEY_3-preview`.
