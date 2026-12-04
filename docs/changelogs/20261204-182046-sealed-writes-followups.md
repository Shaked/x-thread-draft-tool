# Token limit message says how to make room

- At 20 active API tokens, the message now tells you to revoke one, then create a new token.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/794

## Technical details

`server/tokens.js` (409 text), `tests/api/tokens.test.js`. The plaintext leak scan (`tests/api/plaintext-leak-scan.test.js`) reads stored files as latin1 and as UTF-8, and a test plants a Hebrew marker in a stored file to check the UTF-8 read.
