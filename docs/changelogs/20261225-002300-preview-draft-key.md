# The preview site gets its own draft key

- A job, started once by hand, gives the preview site a new key so that it can save drafts.
- The live site and its drafts are not touched.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1089

## Technical details

Preview's `DRAFT_MASTER_KEY_2` was not base64 of 32 bytes, so every draft write there answered 503 and the smoke and image
upload tests failed on each preview deployment. The job `new-preview-key` in `.github/workflows/sync-secrets.yml` makes
`DRAFT_MASTER_KEY_3` for Preview only, never prints it, and removes the bad one. It stops when the variables are not as expected.
The job is removed after it ran.
