# The admin can run the drafts encryption job inside the app

- The job that encrypts old drafts now runs in the app, with the master keys of the deployment. Master keys live only in Vercel.
- The admin starts it from the Encryption keys page, the REST API or the admin MCP tool. Each call does one step of at most 100 drafts and says if work is left.
- Apply and restore need the admin's typed login, are limited to 120 an hour, and write one audit row with counts only.
- The GitHub workflow now runs the dry run only and reads no master key.

Area: Security
Screenshot: not needed, admin page section checked by tests only
Link: https://github.com/Shaked/x-thread-draft-tool/issues/771

## Technical details

The job logic moved from scripts/encrypt-drafts.mjs to server/encrypt-job.js; the CLI and POST /api/admin/encryption/job (admin_encrypt_drafts) both call it. runStep runs one bounded batch from an offset and returns next_offset and work_left.
