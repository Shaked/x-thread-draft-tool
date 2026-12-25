# The one-time secrets copy job is gone

- The job that copied stored keys to the password vault did its work once and is removed.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1085

## Technical details

Removes `.github/workflows/export-secrets.yml`, `.github/export-secrets.sh`, their test and the docs section.
The owner chose this on 2026-12-24, after the vault copy was proven by a dry run of `encrypt-drafts.yml` on `main`.
The two unused smoke token secrets are deleted in the repository settings, not by this change.
