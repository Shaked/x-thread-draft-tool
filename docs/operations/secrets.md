# Secrets from 1Password

1Password holds the value; Vercel gets a copy, because the running app can only read its own environment. The workflow
"Sync secrets" makes the copy, for production and preview. It is started by hand, on `main`, and prints names only.

Look for a way without a stored key first. A GitHub Actions job can sign in to our app with GitHub's own token for that
job, as `metrics-daily.yml` does (`server/oidc-ci.js`), and Vercel's integrations look after `DATABASE_*` and `BLOB_*`.

## Set up once

1. In Vercel, the policy that lets this workflow in, with no Vercel token to keep. Open
   [Add a Vercel CLI policy](https://vercel.com/shaked-klein-orbachs-projects/~/settings/build-and-deployment?addOidcPolicy=vercel-cli):
   - Provider GitHub Actions, repository `Shaked/x-thread-draft-tool`, workflow `Sync secrets`, branch `main`, the default
     audience. The workflow is its `name:`, not its file name: with another value the sign-in fails with 400.
   - Project `x-thread-draft-tool` only (the form starts with all projects), command `env add` only. Vercel then also allows
     listing, reading, changing and removing variables, so do not leave out the limits above.
2. In GitHub, the environment `vault`, which allows only the branch `main`. Its secret `OP_SERVICE_ACCOUNT_TOKEN` is the
   token of the read-only service account of the vault `Agent Runtime Secrets & Github Actions`.

Never keep that token as a repository secret: any workflow on any branch could then read the whole vault. A job that needs it
says `environment: { name: vault, deployment: false }`; without `deployment: false` each run is listed as a deployment.

## Copy

Run the workflow "Sync secrets". The app uses a new value from its next deployment.

## Add a secret

Add the item to the vault, with exactly one password field, then its line to `SECRETS` in `.github/workflows/sync-secrets.yml`:
`NAME_IN_VERCEL=title-of-the-item`, no spaces. Never add `DRAFT_MASTER_KEY_*`: a wrong value there makes drafts unreadable.
Values that Vercel's own integrations set (`DATABASE_*`, `BLOB_*`) stay out too.

## Copy a stored secret to 1Password

GitHub never shows a stored secret again. The workflow "Export secrets (locked)" hands the values over without showing
them: it writes them to one file that only one key can open, and keeps that file for one day. It is started by hand,
on `main`, by the owner's account, prints names only, and changes nothing in GitHub or in 1Password.

1. On the Mac, make the key: `age-keygen -o <a file only you can read>`. It prints the public key, which starts with
   `age1`. The private half stays in that file and never leaves the Mac.
2. Run the workflow with that public key as `recipient`. The job "Repository secrets" copies the secrets of the
   repository, and one job for each of `preview` and `production` copies that environment's `DATABASE_URL_UNPOOLED`.
3. On the Mac, download the files of the run, open each with `age --decrypt -i <the key file>`, and save each value as
   an item in the vault, with exactly one password field. Give a value to a command through a file or its input,
   never as an argument, and print none.
   An environment with no `DATABASE_URL_UNPOOLED` of its own gets the repository's value, so compare the three
   addresses first (equal or not, without showing them) and save equal ones as one item.
4. Delete the downloaded files, the key file and the run's files on GitHub.

The stored secrets stay in GitHub until the workflows that use them are proven to work from 1Password. A workflow that
starts on a pull request or on a deployment keeps its stored copy: the vault is read on `main` only.

## Where each secret is

This table covers only the secrets copied to 1Password on 2026-12-24. For these, the item in 1Password is the original.

| Secret | Read from | Why |
|---|---|---|
| The database address (`x-thread-draft-tool-DATABASE_URL_UNPOOLED`) | 1Password, in `encrypt-drafts.yml`. The copy in GitHub, in `data-migrate.yml` | `encrypt-drafts.yml` is started by hand on `main`. `data-migrate.yml`, the old Supabase move, was not changed. |
| `NEON_API_KEY` (`x-thread-draft-tool-NEON_API_KEY`) | The copy in GitHub | `neon-preview-cleanup.yml` also runs on pull requests. |
| `VERCEL_AUTOMATION_BYPASS_SECRET` (`x-thread-draft-tool-VERCEL_AUTOMATION_BYPASS_SECRET`) | The copy in GitHub | The smoke and image tests start on a deployment. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | The copy in GitHub | Most notices start on pull requests, issues and deployments. The values equal the vault's `TELEGRAM_NOTIFY_BOT_TOKEN` and `TELEGRAM_NOTIFY_CHAT_ID`. |

When one of these values changes, change the item in 1Password first, then every copy.

Not in 1Password, so never delete one because of this page:

- The `SUPABASE_*` secrets and `BACKUP_PASSPHRASE`: GitHub only, read by `supabase-backup.yml` and `data-migrate.yml`.
- `BLOB_READ_WRITE_TOKEN`: in GitHub for `data-migrate.yml`, and in Vercel for the app.
- `XT_SMOKE_TOKEN` and `XT_SMOKE_TOKEN_PRODUCTION`: GitHub only. No workflow has read them since 2026-11-08.
- The `DRAFT_MASTER_KEY_*` keys: Vercel variables. A copy still set in a GitHub environment is unused.
