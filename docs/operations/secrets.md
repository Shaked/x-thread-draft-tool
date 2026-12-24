# Secrets from 1Password

1Password holds the value; Vercel gets a copy, because the running app can only read its own environment. The workflow
"Sync secrets" makes the copy, for production and preview. It is started by hand, on `main`, and prints names only.

## Set up once

1. In the vault `Agent Runtime Secrets & Github Actions`, have one item for each name below. The title is exactly the
   name, and the item has one password field with a value:
   - `VERCEL_TOKEN`: a token from https://vercel.com/account/settings/tokens, limited to the team that owns the app.
   - `TYPESAFE_API_KEY`: the key for Jev.
2. Add the repository secret `OP_SERVICE_ACCOUNT_TOKEN`: the token of that vault's read-only service account.

Anyone who can push a workflow to this repository can use that repository secret, and so read the whole vault.

## Copy

Run the workflow "Sync secrets". The app uses a new value from its next deployment.

## Add a secret

Add the item to the vault, then its name to `SECRETS` in `.github/workflows/sync-secrets.yml`. Never add
`DRAFT_MASTER_KEY_*`: a wrong value there makes drafts unreadable. Values that Vercel's own integrations set
(`DATABASE_*`, `BLOB_*`) stay out too.
