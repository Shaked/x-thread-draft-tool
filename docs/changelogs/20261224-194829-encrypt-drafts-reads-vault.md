# One hand-started check reads its key from the vault

- A check that the owner starts by hand now reads its database key from the password vault instead of a copy in GitHub.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1081

## Technical details

`encrypt-drafts.yml` reads the production database address from 1Password (item
`x-thread-draft-tool-DATABASE_URL_UNPOOLED`) in the `vault` environment, on `main` only, and passes it to the dry run
step as a masked step output. The `target` input is gone: the GitHub environments `preview` and `production` and the
repository all held the same address, so "preview" counted production drafts. Still a dry run only.
`docs/operations/secrets.md` now lists where the secrets copied to 1Password are read from, and which ones are not in 1Password. No stored secret is deleted.
