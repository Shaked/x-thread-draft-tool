# The quick rule judge uses the key in 1Password again

- The app asks the quick judge of writing rules directly again, with the key kept in 1Password.
- The copy to Vercel signs in for 10 minutes at a time, so no Vercel token is stored.

Use: Run the workflow Sync secrets on GitHub.
Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1070
Screenshot: not needed, one sentence removed from the privacy page

## Technical details

Part of #1053 (Task 4.1). Reverts #1069, except its changelog entry: Vercel's gateway serves Jev only from bought credits. `sync-secrets.yml` now signs in to Vercel with GitHub's OIDC token (`vercel/authenticate-cli-action`), and `SECRETS` maps a name in Vercel to an item title. Guide: `docs/operations/secrets.md`.
