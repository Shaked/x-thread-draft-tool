# The jobs that need a key follow the vault's new name

- The small 1Password vault is now called `public-repos`, as first planned, so the jobs look for that name again.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1134

## Technical details

- `.github/op-secret.sh` and `docs/operations/secrets.md` are as in #1105 again. #1130 had changed the name to the one the vault had before it was renamed on 2026-12-25.
