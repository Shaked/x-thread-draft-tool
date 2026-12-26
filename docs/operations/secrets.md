# Secrets from 1Password

1Password holds the value; Vercel gets a copy, because the running app can only read its own environment. The workflow
"Sync secrets" makes the copy, for production and preview or for preview only. It is started by hand, on `main`, and prints names only.

Look for a way without a stored key first. A GitHub Actions job can sign in to our app with GitHub's own token for that
job, as `metrics-daily.yml` does (`server/oidc-ci.js`), and Vercel's integrations look after `DATABASE_*` and `BLOB_*`.

## Set up once

1. In Vercel, the policy that lets this workflow in, with no Vercel token to keep. Open
   [Add a Vercel CLI policy](https://vercel.com/shaked-klein-orbachs-projects/~/settings/build-and-deployment?addOidcPolicy=vercel-cli):
   - Provider GitHub Actions, repository `Shaked/x-thread-draft-tool`, workflow `Sync secrets`, branch `main`, the default
     audience. The workflow is its `name:`, not its file name: with another value the sign-in fails with 400.
   - Project `x-thread-draft-tool` only (the form starts with all projects), command `env add` only. Vercel then also allows
     listing, reading, changing and removing variables, so do not leave out the limits above.
2. In GitHub, the environment `vault-public`, which allows only the branch `main`. Its secret `OP_SERVICE_ACCOUNT_TOKEN` is the
   token of the read-only service account `public-repos-read`, which can read the vault `public-repos` and nothing else.
   That vault holds copies of the items this repository reads. When a value changes, change it in both vaults.
   `.github/op-secret.sh` refuses a token that opens any other vault.

Never keep that token as a repository secret: any workflow on any branch could then read the whole vault. A job that needs it
says `environment: { name: vault-public, deployment: false }`; without `deployment: false` each run is listed as a deployment.

## Copy

Run the workflow "Sync secrets". The app uses a new value from its next deployment.

## Add a secret

Add the item to the vault, with exactly one password field, then its line to `SECRETS` in `.github/workflows/sync-secrets.yml`:
`NAME_IN_VERCEL=title-of-the-item`, no spaces; `NAME_IN_VERCEL:preview=title-of-the-item` copies to Preview only.
Never add Production's `DRAFT_MASTER_KEY_*`: a wrong value there makes drafts unreadable, and the workflow refuses it. Preview's
key comes from the item `x-thread-draft-tool-DRAFT_MASTER_KEY_3-preview`: 43 letters and numbers, no symbols. Do not change its
value: Preview's drafts would be unreadable, and its writes would answer 503. For another key, use the next number.
Values that Vercel's own integrations set (`DATABASE_*`, `BLOB_*`) stay out too.

## Where each secret is

This table covers only the secrets copied to 1Password on 2026-12-24. For these, the item in 1Password is the original.

| Secret | Read from | Why |
|---|---|---|
| The database address (`x-thread-draft-tool-DATABASE_URL_UNPOOLED`) | 1Password, in `encrypt-drafts.yml` | `encrypt-drafts.yml` is started by hand on `main`. The copy in GitHub was deleted on 2026-12-25. |
| `NEON_API_KEY` (`x-thread-draft-tool-NEON_API_KEY`) | 1Password, in `neon-preview-cleanup.yml` | A pull request event only starts the workflow again on `main` with its number; `main` reads the key. The copy in GitHub was deleted on 2026-12-25. |
| `VERCEL_AUTOMATION_BYPASS_SECRET` (`x-thread-draft-tool-VERCEL_AUTOMATION_BYPASS_SECRET`) | The copy in GitHub | The only vault value that workflows read from GitHub (Shaked, 2026-12-25; `.github/shared-board.json`). The smoke and image tests start on a deployment and run the deployed commit's own files, which cannot read 1Password. The key only opens this project's protected previews. |
| The Telegram bot token and chat id (`TELEGRAM_NOTIFY_BOT_TOKEN`, `TELEGRAM_NOTIFY_CHAT_ID`) | 1Password, in every workflow that sends | A notice that starts on a pull request, an issue or a deployment is sent by a run on `main` ([telegram.md](telegram.md)). The copies in GitHub, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, were deleted on 2026-12-25. |

When one of these values changes, change the item in 1Password first, then every copy.

Not in 1Password, so never delete one because of this page:

- `BACKUP_PASSPHRASE`: GitHub only. No workflow reads it since the two Supabase workflows were removed on 2026-12-25. An
  old Supabase backup file can only be opened with it.
- `BLOB_READ_WRITE_TOKEN`: in Vercel for the app. The copy in GitHub was deleted on 2026-12-25.
- Production's `DRAFT_MASTER_KEY_*` keys: Vercel variables. Preview's is in 1Password (above). A copy still set in a GitHub environment is unused.
