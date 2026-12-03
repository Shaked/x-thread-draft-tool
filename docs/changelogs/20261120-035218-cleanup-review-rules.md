# Rules for the daily cleanup agent

- New rules for the cleanup agent: what to look for, what never to touch, the proof each removal needs, and at most 3 pull requests per run.
- The agent never merges. It labels the pull request and waits for the owner.
- A body template for the daily cleanup issue and a rule in the agents file for picking up cleanup issues were added.
- Docs only: this change creates no deployment.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/263

## Technical details

- Daily cleanup review, step 2 (#257, C2): the agent's rules (`docs/operations/cleanup-review.md`) and the issue body (`.github/cleanup-review-issue.md`).
- The dispatcher rule for `cleanup` issues is added to AGENTS.md. Docs only: no deployment is created.
