# Stored keys can be copied to the vault

- The keys this app keeps in GitHub can now be copied to the owner's password vault without anyone seeing them.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1078

## Technical details

New hand-started workflow `export-secrets.yml`, on `main` only. `.github/export-secrets.sh` writes the named stored
secrets to one age-encrypted file for a public key given as input, prints names only, and the file is kept one day.
It covers `DATABASE_URL_UNPOOLED` (repository, `preview` and `production`), `NEON_API_KEY`,
`VERCEL_AUTOMATION_BYPASS_SECRET`, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Nothing is deleted or changed in
GitHub or in 1Password. Guide: `docs/operations/secrets.md`, "Copy a stored secret to 1Password".
