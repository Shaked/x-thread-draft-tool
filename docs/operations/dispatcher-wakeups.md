# Dispatcher wake-ups on GitHub events (spec for #779)

Status: spec only. No code, no workflow, no secret. The build is a follow-up task after Shaked answers the questions at the end.

## Problem

The dispatcher wakes about every 20 to 35 minutes to find nothing. Facts from #779 (checked 2026-12-04, read-only):

- 43 one-shot wake-ups from 2026-12-03 13:36 to 2026-12-04 13:17 UTC. Each one starts a session that runs the poll script ([#781 dispatcher tick script](https://github.com/Shaked/x-thread-draft-tool/issues/781)).
- The cost is mostly the long dispatcher session whose prompt cache has expired, not the poll itself (review update on #779). Not measured per turn.
- Task sessions already get pull request events through their subscription ([dispatcher child prompt](./dispatcher-child-prompt.md), "Read the checks once after the push").
- [#154 the queue](https://github.com/Shaked/x-thread-draft-tool/issues/154) records that a task session's call to start the dispatcher from another session was denied (cross-session action). Not re-checked here.
- Scheduled tasks can have a GitHub trigger for pull request, issue and release events only. No check-run and no comment events. Every event starts a new session. Event caps per task and per account: extra events are dropped. The Claude GitHub App must be installed on the repository. Source: the scheduled tasks docs, as quoted on #779. Not re-checked here.
- `.github/workflows/notify-labels.yml` and `scripts/notify-telegram.mjs` already turn label events into messages (checked: both files exist).
- The Grok bot: no comment on [#653 the board](https://github.com/Shaked/x-thread-draft-tool/issues/653) is from it (#779 correction). Whether it has a public address: not checked.

## Options

Cost is per day, in turns (a turn = one session wake-up). "Not checked" means the number needs a measurement that the dry run below does not make.

| Option | What it needs | Cost per day | What it misses | Secret |
|---|---|---|---|---|
| 1. Dispatcher subscribes to each child pull request and the board issue; a watchdog every 4 hours stays | The dispatcher session can subscribe to pull request events the same way a task session does (not checked). Nothing new outside GitHub. | About 6 watchdog turns, plus one turn per subscribed event (count not checked). | Events for issues and comments on other items. Events that arrive while the session is idle and the cache is cold still cost a full wake-up. | No |
| 2. GitHub Actions workflow on `pull_request`, `check_suite`, `issue_comment`, `issues` that starts the dispatcher's scheduled task directly | A token that can start a scheduled task over HTTP. The token lives in GitHub. | One new session per workflow run (count not checked). | `check_suite` and `issue_comment` fire a workflow but the scheduled task API trigger must carry the payload; not checked. Token rotation is a job for the owner. | Yes: a long-lived token in GitHub. |
| 3. GitHub sends a webhook to the Grok bot; the Grok bot starts the dispatcher's scheduled task | The Grok bot has a public address and a way to start a scheduled task (not checked). A token between the bot and the scheduled task. | Same as option 2, plus the bot's own cost (not checked). | Any event the webhook setup does not send. The bot becomes a new service to run and watch. | Yes: a token, and the bot's address. New service. |
| 4. "Finisher": a small workflow adds the label `ready-to-judge` to a pull request when its tests pass (the built-in token, no secret). The label event starts a fresh session that has the validator judge the pull request, merges, posts the Handoff and closes the issue. The dispatcher then only fills free slots. | A workflow with the built-in token (no secret). Permission for a session to merge, which AGENTS.md "Shipping" does not give today (owner question 3). The Claude GitHub App installed (already true per #154, not re-checked). | One fresh session per pull request (count not checked), and no long dispatcher session for merges. | A merge that the dispatcher does not see: the dispatcher must read the board from the merge event, not from its own turn (not checked). | No |

Each option relies on these facts from above, marked as checked or not checked:

- Option 1 relies on the subscription question (not checked) and on the event caps (not checked).
- Option 2 relies on the scheduled task API trigger accepting a payload (not checked) and on the token (owner question 1).
- Option 3 relies on the Grok bot's public address (not checked) and on a new service (owner question 2).
- Option 4 relies on a label event from Actions starting a scheduled task (not checked) and on the merge permission (owner question 3).

## Done when (status)

From the #779 Done-when list, each item is either checked by a dry run that needs no secret, or marked "not checked" here:

- (a) A fresh event session can merge and start sessions: not checked. The #154 test is from 2026-11-19 with no repository attached.
- (b) A label added by Actions starts the task: not checked.
- (c) A task bound to the dispatcher session accepts a GitHub trigger: not checked.
- (d) Task sessions still get pull request events: not checked in this PR. The dispatcher child prompt says they do; no event was read here.

These four checks need a live session and a live event. They belong to the build task, not to this spec.

## Recommendation

Option 4 first, then option 1 for the dispatcher's own watchdog. Option 4 needs no secret and no new service, and it takes the merge out of the long dispatcher session, which is the main cost. Option 1 keeps the existing tick as a watchdog every 4 hours. Options 2 and 3 are not recommended unless the owner accepts a long-lived token.

## Owner questions

### Q1. May a token live in GitHub or the Grok bot to start the dispatcher from an event?

- **What is decided:** whether option 2 or 3 may hold a token that starts the dispatcher's scheduled task.
- **Options:**
  - Yes: option 2 or 3 is built with a token stored as a repository secret. The owner creates and rotates it.
  - No: only options 1 and 4 are built. No secret is created.
- **Recommendation:** No. Options 1 and 4 need no secret, and option 4 covers the merge step.
- **If nobody answers:** No. Only options 1 and 4 are built.
- **Where to answer:** a comment on #779 with the word `yes` or `no` and the question number.

### Q2. May a new service (the Grok bot as a webhook receiver) be added?

- **What is decided:** whether a new service receives GitHub webhooks and starts the dispatcher.
- **Options:**
  - Yes: option 3 is built, and the bot's public address is shared.
  - No: no new service.
- **Recommendation:** No, until option 4 is measured.
- **If nobody answers:** No.
- **Where to answer:** a comment on #779 with `yes` or `no` and the question number.

### Q3. May an event session merge pull requests that the validator has judged?

- **What is decided:** whether option 4's fresh session may merge. Today AGENTS.md "Shipping" lets a session that was not dispatched merge, and the dispatcher merges the rest.
- **Options:**
  - Yes: option 4 merges only when every check on the final head is green and the validator has judged that head. The dispatcher no longer merges.
  - No: option 4 only adds the label and posts the judgment; the dispatcher merges as today.
- **Recommendation:** Yes, with two gates on the final head: all checks green, and the validator's judgment on that same head. A push after the judgment means a new judgment. The `ready-to-judge` label alone does not allow a merge.
- **If nobody answers:** No. The dispatcher keeps merging, and option 4 stops at the judgment.
- **Where to answer:** a comment on #779 with `yes` or `no` and the question number.

## Not checked

- Whether the dispatcher session can subscribe to pull request events (option 1).
- Event caps and their numbers (all options).
- Any cost in turns beyond the 43 wake-ups counted on 2026-12-03 and 2026-12-04.
- The scheduled task API trigger's payload handling (option 2).
- The Grok bot's address and its ability to start a scheduled task (option 3).
- The four Done-when checks (a) to (d) above.

## Links

- [#779 the spec](https://github.com/Shaked/x-thread-draft-tool/issues/779)
- [#154 the queue](https://github.com/Shaked/x-thread-draft-tool/issues/154)
- [#781 dispatcher tick script](https://github.com/Shaked/x-thread-draft-tool/issues/781)
- [Dispatcher child prompt](./dispatcher-child-prompt.md)
- [Permission policy](./permission-policy.md)
