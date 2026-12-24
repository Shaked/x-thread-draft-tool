# A test that holds the Rule check panel to the real answers

- Every pull request now checks that the Rule check panel says what the check really answered, with failed and unsure answers too.
- After a merge that touches rule checks, and every Monday, the same test runs with the real Jev.
- After every deployment the live app asks the real Jev about a test draft, and you get the usual failed notice if it cannot.

Use: Nothing to do. To run it by hand, start the workflow Rule check with the real Jev on GitHub.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1080
Screenshot: not needed, tests only

## Technical details

`tests/e2e/writing-rules.spec.ts` has a third test, tagged `@real-jev`: it judges one post, then the whole thread, and after each step compares the panel (summary `data-outcome`, badges, rows) with `GET /drafts/:id/rule-check`. The stand-in of `dev:api --fake-jev` answers 0.5 for a post with `jev-unsure`. `rule-check-real-jev.yml` runs the test with `XT_REAL_JEV=1` on `main`, with the key from the environment `vault`. `scripts/smoke.mjs` has the step "rule check" (must pass on production, `XT_EXPECT_JUDGE=1`); for it the CI account gets the flag `writing_rules` while the audience is Admin only (`docs/plans/closed-loop-rule-checks.md` says how to undo). Needs the panel fix of the same day: on the old panel the test fails, as it should.
