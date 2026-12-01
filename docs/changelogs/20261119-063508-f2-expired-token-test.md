# Expired-token test also checks rate rows

- The test for an expired token now also checks that no rate-limit row is written for that user.
- Only a test changed. No product code changed.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/213

## Technical details

# F2 (#162): expired-token test also checks no rate row

- The expired-token case in `tests/api/mcp-rate.test.js` now also asserts that no rate-limit row is written for that user (test only, no product code change).
