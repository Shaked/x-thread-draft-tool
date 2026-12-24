# The guide for copying secrets to Vercel names the right workflow

- The guide now gives the value that Vercel compares: the workflow's name, not its file name.
- It says to limit the Vercel policy to this project, because the form starts with all projects.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1071
Screenshot: not needed, only a guide changed

## Technical details

Part of #1053 (Task 4.1). "Sync secrets" runs 51633946917 and 51634046501 got 400 from Vercel's token exchange: the policy's `workflow` claim was `sync-secrets.yml`, and GitHub sends `Sync secrets`. Guide: `docs/operations/secrets.md`.
