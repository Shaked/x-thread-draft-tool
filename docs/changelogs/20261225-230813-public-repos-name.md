# The jobs that need a key can read the vault again

- The jobs that need a key read the vault under its new name, so they run again.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1133

## Technical details

- `.github/op-secret.sh` reads the vault `public-repos`. The vault was renamed to that after the earlier fix was written.
- The check that the token opens no other vault is unchanged.
