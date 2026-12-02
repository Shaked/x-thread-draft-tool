# One flaky share view test made reliable

- An automated test for the share view in AI chat sometimes failed by chance. It now waits for the host call before checking it.
- The test still needs exactly one call. No product code changed.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/351

## Technical details

# Fix flaky e2e test: mcp-share-view "waits for the OK in the chat" (#350)

- The test now waits for the host call with `expect.poll` (same pattern as mcp-drafts-view). It still requires exactly one call.
- Split out of #309; the test was already flaky on main before the browser-install change.
