# The drafts encryption job moved into a shared server module

- The code of the job that encrypts old drafts moved from the command-line script into the server, so the app can run the same job next.
- Nothing changes in what the job does or counts. The command line and the GitHub workflow work as before.

Area: Security
Screenshot: not needed, no visible change
Link: https://github.com/Shaked/x-thread-draft-tool/issues/771

## Technical details

scripts/encrypt-drafts.mjs keeps parseArgs, formatReport and main, and re-exports runJob, clientDb, otherColumns, TABLES, UsageError and BatchMismatch from server/encrypt-job.js. The three encrypt-drafts test files are unchanged.
