# A test that holds the Rule check panel to the real answers

- Every pull request now checks that the Rule check panel says what the check really answered, with failed and unsure answers too.
- After a merge that touches rule checks, and every Monday, the same test runs with the real Jev.

Use: Nothing to do. To run it by hand, start the workflow Rule check with the real Jev on GitHub.
Area: Editor
Screenshot: not needed, tests only

## Technical details

`tests/e2e/writing-rules.spec.ts` has a third test, tagged `@real-jev`: it judges one post, then the whole thread, and after each step compares the panel (summary `data-outcome`, badges, rows) with `GET /drafts/:id/rule-check`. The stand-in of `dev:api --fake-jev` answers 0.5 for a post with `jev-unsure`. `rule-check-real-jev.yml` runs the test with `XT_REAL_JEV=1` on `main`, with the key from the environment `vault`. Needs the panel fix of the same day: on the old panel the test fails, as it should.
