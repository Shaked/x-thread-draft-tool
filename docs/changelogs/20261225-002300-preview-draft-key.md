# The preview site gets its own draft key

- The preview site takes a new key from the password vault, so that it can save drafts.
- The live site and its drafts are not touched.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1090

## Technical details

Preview's `DRAFT_MASTER_KEY_2` was not base64 of 32 bytes, so every draft write there answered 503 and the smoke and image
upload tests failed on each preview deployment. "Sync secrets" now copies `DRAFT_MASTER_KEY_3` from 1Password to Preview only,
refuses a draft key for Production or of the wrong shape, and has a one-time step that removes the bad variable.
