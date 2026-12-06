# The "production is live" notice after a deploy arrives sooner

- After each production deploy, the live smoke test run has less set-up work, so its notice reaches you sooner and the run's time varies less.
- The same smoke checks run against production; nothing was removed, skipped or loosened, and the 25 s limit is unchanged.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING
Screenshot: not needed, a CI change with no page change

## Technical details

- `.github/workflows/smoke-deployed.yml`: the checkout takes `fetch-depth: 21` instead of full history (about 2400 commits). The live notice reads at most `RANGE_MAX` (20) first-parent commits and the parent of the last, so the answer is the same.
- `scripts/changelog-pictures.mjs`: skips its two API calls and the artifact download when no added changelog entry of the deployed commit names a picture (`findScreenshot`), since the notice would not send one.
- Tests: `tests/unit/smoke-checkout-depth.test.js` (depth is at least `RANGE_MAX + 1`), `tests/unit/changelog-screens.test.js` (no `gh` call without a named picture).
- Measured (issue #885): last 5 production smoke runs 19, 19, 29, 21, 20 s; Check out 3 to 5 s and the pictures step 1 to 4 s. After numbers: not measured before merge.
