# Closed loop for rule checks

Shaked, 2026-12-24, after the Rule check panel said "no problems" above a failed answer: "you have to have an end-to-end test for
this to always make sure that you're closing the loop". The method is the `closed-loop` skill of the shared stack; the state of every
feature is in [`docs/operations/closed-loop.md`](../operations/closed-loop.md).

## Tasks

1. **The live app.** The smoke test of a deployment asks Jev about its own draft, reads the stored answers again, and fails on
   production when it cannot. For that the CI account gets the flag `writing_rules` while its audience is Admin only
   (`server/routes/writing-rules.js`); no other flag, and no admin right. Done in the pull request that adds this file.
2. **The panel in a browser on the live app.** Not planned: the same build is held to the API's answers on every pull request and
   with the real Jev on `main` (`rule-check-real-jev.yml`). Take it up if a bug shows only on the deployed page.

To undo Task 1: remove `CI_TOO` from `FLAG` in `server/routes/writing-rules.js` and the step "rule check" from `scripts/smoke.mjs`.
