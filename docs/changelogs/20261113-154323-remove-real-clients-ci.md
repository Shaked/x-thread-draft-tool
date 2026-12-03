# Tests no longer run real AI clients

- Checks on a pull request no longer install or run the real Claude Code and Codex programs.
- Client behavior stays covered by tests that use mocks and need no tokens.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/94

## Technical details

# MCP: remove the real Codex login script and the clients workflow
- Real clients are not run in CI. tests/api/mcp-clients.test.js covers the client paths with mocks and no tokens. Removes tests/clients/codex-login.mjs and .github/workflows/mcp-clients.yml (which installed the real Claude Code and Codex binaries).
