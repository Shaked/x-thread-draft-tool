# The preview database cleanup takes its key from 1Password

- The job that removes the database copy of a closed pull request now takes its key from 1Password, and only on the main branch.
- A pull request only asks the main branch to do the work, and the main branch checks the pull request itself.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1136

## Technical details

- `.github/workflows/neon-preview-cleanup.yml`: the job `relay` starts the workflow on `main` with the pull request's number; the jobs with the environment `vault-public` read `x-thread-draft-tool-NEON_API_KEY` through `.github/op-secret.sh`.
- The GitHub secret `NEON_API_KEY` is no longer read. It is deleted after a real run is proven.
