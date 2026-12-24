# Writing rules are complete, and still switched off

- When a request to Jev fails in "Test rules", the other results now stay, and each rule without a result says "Not tested".
- The whole feature now has one test from start to end. It stays off until the admin turns it on.

Use: Open Writing rules and tap Test rules.
Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1067

## Technical details

Implements #1053 Task 8.

- `writingRulesApi.test` answers `{ results, error }` and keeps the results of the requests that worked.
- Storing an answer locks the user's row, so a rule cannot change while its answer is stored and leave an old one behind.
- `npm run dev:api -- --fake-jev`: a stand-in for Jev, used by the browser tests. `tests/e2e/writing-rules.spec.ts` has a full run over MCP, Settings and the editor.
- `docs/features/writing-rules.md`: the steps to turn it on. New rows in `docs/operations/manual-tests.md`.
- `scripts/ci-shard-timings.mjs` reads as many runs as asked; it counted four test groups in a run, and there are six.
Screenshot: ![Rules that Jev did not answer say Not tested, at 390 px](img/20261224-140635-writing-rules-finish.png)
