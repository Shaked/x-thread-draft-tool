# The admin can run the drafts encryption job inside the app

- The admin can now encrypt existing drafts from the Encryption keys page, a small step at a time, and see how much is left.
- The same job runs from the REST API and the admin MCP tool. Each call does at most 100 drafts and says if work is left.
- Apply and restore need the admin's typed login, are limited to 120 an hour, and write one audit row with counts only.
- The job uses the encryption keys already set for the app; the GitHub workflow now runs the dry run only and reads no key.

Area: Security
Screenshot: not needed, admin page section checked by tests only
Link: https://github.com/Shaked/x-thread-draft-tool/pull/780

## Technical details

POST /api/admin/encryption/job and admin_encrypt_drafts call runStep in server/encrypt-job.js: one bounded batch from an offset, returning next_offset and work_left. Master keys live only in Vercel.
