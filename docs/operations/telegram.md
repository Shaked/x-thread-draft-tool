# Telegram messages

Short notices in a Telegram chat with the owner. They are sent only by GitHub Actions. The app itself sends nothing. Epic #241 (tasks N1, N2, N4) and epic #255 (task C3, the cleanup kind).

Code:
- `scripts/notify-telegram.mjs`: builds the text and sends it.
- `scripts/notify-label.mjs`: decides when a label sends a message.
- `scripts/cleanup-review-check.mjs`: sends the "Cleanup review started" message when the daily workflow opens an issue.
- `.github/workflows/smoke-deployed.yml`: the two production kinds, after the deployed smoke test.
- `.github/workflows/notify-labels.yml`: the three label kinds.
- `.github/workflows/cleanup-review-daily.yml`: starts the cleanup message (see `docs/operations/cleanup-review.md`).
- `.github/workflows/metrics-daily.yml`: the metrics kind (job `alerts`, task #338).
- `.github/workflows/speed-metrics.yml`: the speed kind, from a manual run of the speed metrics (epic #273, task #310) and from the per-merge run after a production smoke test (task M7 of plan #439).

## The nine kinds

The script sends the forms in `.claude/reply-style-templates/telegram-message.md` (task #369, step 7). Line 1 of every message is the emoji, the app name in bold and the headline (issue #504). Each message starts with one emoji (✅ live, 🚨 failed or metrics alert, 👀 preview, 🙋 needs you, 🧹 cleanup, 🐢 speed) and no section says "nothing". Each kind has a golden test in `tests/unit/notify-telegram-golden.test.js`. "The messages" below shows each one.


| Kind | Headline (it is the link) | When it is sent | Other links |
|---|---|---|---|
| Production is live and tested | Production is live and tested (the production address) | A production deployment is live and the deployed smoke test passed. Step "Telegram: production is live and tested". | Pull request · Open production · Commit <id> · See the run |
| Production smoke test failed | Production smoke test failed (the run) | The smoke test on a production deployment failed or was skipped. Not sent when the run was cancelled, for example when a newer deployment replaced it. Step "Telegram: production smoke failed". | Open production |
| Try it on preview | Try it on preview (the preview address) | A pull request gets the label `try-preview`, added by the repository owner's account. The same label on an issue sends nothing. | PR #n on GitHub |
| Needs you | An issue needs you, or A PR needs you (the ask comment, or the item) | The label `owner` is added by the repository owner's account, and 5 minutes later the item is still open with `owner` on it (no `parked`), has an open ask, and the ask was not announced before. See "When Needs you is sent". Line: "Needs you: <the ask's What-is-decided line or TL;DR>", cut to 120 characters. | none |
| Cleanup review ready | Cleanup review ready (the PR) | A pull request gets the label `cleanup-pr`, added by the repository owner's account. The same label on an issue sends nothing. | none |
| Cleanup review started | Cleanup review started (the issue) | The daily workflow opens a cleanup review issue. | none |
| Weekly review started | Weekly review started (the issue) | The weekly workflow (`weekly-review.yml`, task #295) opens a weekly review issue, because a signal changed and no `weekly` issue was opened within 6 days. | none |
| 🐢 Delivery is slower than its limit: <stages> (plain stage names) | The per-merge run after a production merge, when a stage is over its limit: the first merge of a streak over a limit. Again only after the stages have been within their limits for 24 hours. A manual run of `speed-metrics.yml` (input `last`) sends it when a stage's p90 is over its limit. | The Alert shape (template section 6): "This merge took 2 min 49 s in CI checks. The limit is ..., since <UTC time> (N in a row)." Then the likely cause, or "not known yet". Links: the speed table and the stage definitions. No action line. | The gate issue (the per-merge run) or the run (manual) |

What a message looks like (the forms in the template):
- Line 1: the kind's emoji, the app name in bold, ` · `, then the headline. The headline is the link (in the HTML version; the plain-text fallback shows the link as `label: url`).
- Line 2: for the production kinds, the short commit id (7 characters, in code font) and the title of the changelog entry the merge added (else the first line of the merge commit body, else the commit subject). For the other kinds, the issue or PR title.
- Production passed also has the entry's first bullet (cut to 200 characters) and, when earlier merges shipped in the same deploy, "Also in this deploy: <title> (PR n)" with at most 2 titles, then "and N more".
- A fact line, when the kind has one: "What changed" (try-preview) or "What it removes" (cleanup ready), from the PR body. See the note below.
- "Needs you: ..." with one action, only when the kind needs one. A section with nothing to say is not written.
- The other links on one line, separated by " · ". The line is left out when there is no other link.

Titles are cut to 120 characters.

What shipped (issue #692): the workflow passes only `NOTIFY_SHA`; `deployedChanges(sha, {git})` in `scripts/notify-telegram.mjs` reads git (the workflow checks out the full history). The entry is the changelog file the merge adds (`git diff --name-status <sha>^1 <sha> -- docs/changelogs`): its first `#` line is the title, its first bullet the description, `Link:` the pull request (dropped unless `https://`). The range walks first-parent back from the deployed commit, up to 20 commits: earlier merges whose files are all skipped by `shouldSkip` (`scripts/vercel-ignore.mjs`) are listed, direct docs pushes are ignored, and the walk stops at the first commit that deployed. The failed kind uses the same title on line 2. The merge body is used only for a merge commit; a plain commit uses its subject. `NOTIFY_TITLE` is no longer set by the workflow; it is only a fallback for a manual or dry run when git cannot be read. Not checked: squash or rebase commits (the repository uses merge commits).

Photo (issue #628): the "Production is live and tested" message is sent with `sendPhoto` and the same text as the caption when the deployed commit added a changelog entry with `Screenshot: img/<same name>.png`. The script finds the entry from the commit's diff against its first parent and checks the file: `docs/changelogs/img/<name>.png`, a regular file (no symlink), inside the checkout, a PNG, at most 200 KB. The caption is cut to 1024 visible characters without breaking tags or links. Any photo problem (no file, too big, API error) falls back to the normal text message. `Screenshot: not needed, ...` sends no photo, and no other kind ever does. If several added entries have a screenshot, the first in `git diff` order wins. A rebase or fast-forward merge whose last commit has no entry sends text only (it fails safe). The photo request times out after 15 seconds and then falls back to text. No new secret.

Page pictures (#805, task 2): an added entry with a valid `Screens: /<route>` line counts too. Its picture is the artifact
`changelog-screens` of the `Tests` run of the pull request that the deployed merge commit merged. The smoke step
starts `scripts/changelog-pictures.mjs` in the background in `smoke-deployed.yml` (`actions: read` and `pull-requests: read` only, no
secret, the token is unset before the smoke test, so only that command sees it) and waits for it after the smoke test (#885), so the download adds nothing to the stage.
It puts the pictures in `docs/changelogs/img/` before the live notice runs. The same checks apply: a regular PNG of at most
200 KB, or text. The download never fails the deploy. Not checked: the first production notice with a page picture, which
happens at the next deploy that changes a page.
The step does nothing, and calls no API, when no added entry of the deployed commit names a picture (`findScreenshot` finds none): the
notice could not use a picture then (#885). The job checks out the last 21 commits (`fetch-depth: 21`), the 20 of `RANGE_MAX` plus the
parent of the last one; `tests/unit/smoke-checkout-depth.test.js` keeps the two in line.

Nothing else sends a message. There is no message for a push, a new PR, a CI run, a merge, a preview build, or a docs-only merge. A failed Vercel deployment sends nothing either: the smoke job runs only when the deployment state is `success`. A docs-only merge creates no deployment (`scripts/vercel-ignore.mjs` skips the build).

## The messages

Sent by the script since task #369, step 7. The rules and the placeholders are in `.claude/reply-style-templates/telegram-message.md`.
Bold is the app name, and the headline after it is the link. English only: the owner reads English.

| Kind | Example |
|---|---|
| Production passed | ✅ **Thread Draft** · Production is live and tested<br>`46070af` Thread view: one action row and purple accent<br>The thread view shows its three buttons in one row.<br>Also in this deploy: Fix the share link (PR 411)<br>Pull request · Open production · Commit 46070af · See the run |
| Production failed | 🚨 **Thread Draft** · Production smoke test failed<br>`46070af` Thread view: one action row and purple accent<br>Production runs this commit, and its smoke test failed or did not run.<br>Needs you: open the run and read the first failed step.<br>Open production |
| Try it on preview | 👀 **Thread Draft** · Try it on preview<br>Thread view: one action row and purple accent<br>What changed: the thread view shows its three buttons in one row.<br>Needs you: try the change on preview.<br>PR #424 on GitHub |
| Needs you | 🙋 **Thread Draft** · An issue needs you, or A PR needs you (the headline links the ask comment)<br>Changelog entries and Telegram messages follow the writing templates<br>Needs you: Which accent colour ships (the ask's What-is-decided line or TL;DR, cut to 120 characters; without an ask line: open it and answer or do what it asks.) |
| Cleanup review ready | 🧹 **Thread Draft** · Cleanup review ready<br>Remove duplicate tests<br>What it removes: two parser tests that check the same thing.<br>Needs you: review the PR, then merge or close it. Agents never merge a cleanup PR. |
| Cleanup review started | 🧹 **Thread Draft** · Cleanup review started<br>Cleanup review 2026-11-25<br>An agent reviews the commits since the last review and opens up to three PRs. |
| Weekly review started | 🗓 **Thread Draft** · Weekly review started<br>Weekly review 2026-11-30<br>An agent checks the signals and opens up to three PRs; owner items get the label owner. |
| Metrics alert | 🚨 **Thread Draft** · Metrics alert: slow answers<br>Slow: the slowest 5 % of 4200 API requests took 1380 ms or more in 24 hours. The limit is 1000 ms (38 % over), usual 90 ms, since 2026-11-26 09:17 UTC.<br>Likely cause: GET /drafts used the most request time (3100 s).<br>Next: no new message for this alert until it has been clear for 24 hours. |

Notes:
- The needs-you headline says "A PR needs you" or "An issue needs you". The script decides from the link: a pull request address says PR.
- The "What it removes" line (cleanup ready) comes from the `Summary:` line of the PR body. `scripts/notify-label.mjs` passes the body for the `cleanup-pr` label only, so it shows there.
- The "What changed" line (try-preview) never shows: the preview label does not pass the body, and `messageFromEnv` does not read it. This was already true before task #369.
- The production passed message links the site, the commit and the run. `smoke-deployed.yml` passes `NOTIFY_RUN_URL` for both production kinds. A commit id that is not 7 to 40 hex characters shows only the title, with no commit link.
- The speed kind uses the Alert shape (template section 6): an emoji, and no action line. The per-merge run also opens or updates one gate issue, labelled `task`, titled "Speed gate: delivery is over its limit"; its body holds the state the next run reads back.
- The metrics kind (🚨, task O7 #338) is sent by the `alerts` job of `metrics-daily.yml`: one message per alert that the daily step (`POST /api/ops/metrics-daily`, every 6 hours) returns as new. Errors: 5xx at least 2 % and at least 10 in 6 hours. Slow: p95 over 1 000 ms with 200 samples in 24 hours. Capacity: database over 700 MB, over 100 rate-limited requests in 24 hours, or over 100 000 `ops_events` rows. Limits are in `server/metrics/alerts.js`. The headline links `/admin/metrics` of the app; an alert is sent again only after 24 hours clear (`metrics_alert_state`).

## The app name (issue #504)

The channel is shared with other apps, so every message says which app it is about, on line 1: `✅ **Thread Draft** · Production is live and tested`. `buildMessage` in `scripts/notify-telegram.mjs` gets the app from `DEFAULT_APP` (the one place that holds the name and the addresses), then the environment. Every kind is built by the same function, so no kind can leave it out. Another repo sets its own values and adds no other text:

| Variable | Meaning | Default |
|---|---|---|
| `TELEGRAM_APP_NAME` | The app name, cut to 40 characters | Thread Draft |
| `TELEGRAM_APP_REPO_URL` | Repository address, for commit links | the Thread Draft repository |
| `TELEGRAM_APP_SITE_URL` | Production address | the Thread Draft production site |
| `TELEGRAM_APP_PREVIEW_URL` | Preview address | the Thread Draft preview site |

A value that is not `https://` is ignored. No workflow sets them yet, so this app's messages use the defaults. `npm run reply-lint -- --kind=telegram --app=<name> <file>` fails a message whose line 1 has no bold name followed by ` · `, and a name other than `<name>`. The golden tests (`tests/unit/notify-telegram-golden.test.js`) build every kind for Thread Draft and for a second fixture app, "Recipe Box".

## The two secrets, and how to set them

The owner sets these once. Agents cannot create a bot or write a repository secret.

1. In Telegram, open a chat with `@BotFather`, send `/newbot`, choose a name and a username ending in `bot`. BotFather answers with a token that looks like `123456:ABC...`. Do not paste it in any chat or issue.
2. Open your new bot in Telegram and press Start. A bot cannot message you before you do this.
3. Get your chat id: open `https://api.telegram.org/bot<TOKEN>/getUpdates` in your browser after you sent the bot one message (replace `<TOKEN>` with your token). The number at `"chat":{"id":...}` is your chat id. Or message `@userinfobot`, which replies with your id.
4. In GitHub, open https://github.com/Shaked/x-thread-draft-tool/settings/secrets/actions and press "New repository secret" twice:
   - name `TELEGRAM_BOT_TOKEN`, value: the token;
   - name `TELEGRAM_CHAT_ID`, value: the number.

The names must match exactly.

## How to turn it off

Delete either secret, `TELEGRAM_BOT_TOKEN` or `TELEGRAM_CHAT_ID`. Nothing else changes. Each notify step then prints `notify skipped: no Telegram secrets`, and the workflow stays green. Add the secret again to turn it back on.

## What a message never contains

- No token, no chat id, no other secret.
- No login names, no draft text, no post text, no PR body, no diff, no log output.
- Only: the short commit id, a commit or issue/PR title (cut to 120 characters), fixed text, and links. The production links go to the production address or to the failed run; the preview link goes to the preview address; the try-preview, needs-you and cleanup messages also link to the PR or issue.
- From a PR body, only the first line, and only when it starts with `Summary:` (cut to 120 characters). The rest of the PR body is never sent.

The text is sent as HTML with escaping. Only if Telegram answers HTTP 400 with a parse error does the script send the same text once more as plain text (log line `notify: HTML rejected, sending plain text`). Any other refusal is not retried.

## When Needs you is sent

Task N1 of epic #407. The label `owner` waits `NOTIFY_SETTLE_SECONDS` (default 300; tests use 0), then `scripts/needs-you.mjs` re-reads the item and its timeline with the read-only `GITHUB_TOKEN` (`issues: read`, `pull-requests: read`). It sends only when all of these hold:

1. The item is open.
2. `owner` is still on it and `parked` is not.
3. There is an open ask: the latest agent comment (it ends with the Claude Code footer) that has a non-empty `## Blocked on you`, or a TL;DR starting "<N> question(s) for you", or a first line ending in "?". For a pull request also a body whose first line starts `Owner decision:` or that has a non-empty `## Blocked on you`.
4. The ask was not announced before: no earlier `labeled owner` event since the ask that came at least the settle time before the newest one (a closer one was cancelled by the newer job and sent nothing).

An ask clears when, after it, Shaked comments without the agent footer, an agent comment starts with Decision, Owner decision or "dispatcher applied the default", the item closes or merges, or the label is removed. A pull request body ask is dated from the pull request's creation (the REST data has no edit time for the body), so an owner comment made after creation but before the body was edited counts as an answer. Agents therefore post a `## Blocked on you` comment on a pull request too (the body line is optional). A closed item with an open ask sends nothing (the janitor reports it). The job log line says why: `notify skipped: no open ask`, `label removed`, `closed`, `already announced`. The workflow has `concurrency: notify-owner-<number>` with cancel-in-progress, so a second label event on the same item replaces the first.

## How to test

Dry run (no secret, no network, no message sent). Set `NOTIFY_DRY_RUN=1` and the same variables the workflow passes. The script prints the plain message, then the line `notify dry run: not sent`, and exits 0. It never calls fetch, so a token value is not needed (a fake one is fine). Every kind works:

- `NOTIFY_KIND=live|failed|preview|owner|cleanup|cleanup-started|weekly-started|speed|metrics` with `NOTIFY_TITLE`, `NOTIFY_URL`, `NOTIFY_SHA`, `NOTIFY_RUN_URL` or `NOTIFY_PREVIEW_URL` as the kind needs: `node scripts/notify-telegram.mjs`.
- Label events (a dry run skips the owner check, which needs the network): `LABEL_NAME`, `SENDER_LOGIN`, `OWNER_LOGIN`, `TARGET_IS_PR`, `TARGET_TITLE`, `TARGET_URL` with `NOTIFY_DRY_RUN=1`: `node scripts/notify-label.mjs`. A label that sends nothing still prints its skip line.

The tests in `tests/unit/notify-telegram.test.js` and `tests/unit/notify-label.test.js` use this path with a fake fetch.

- Try-preview: add the label `try-preview` to a pull request. The pull request's code must contain `.github/workflows/notify-labels.yml`. A pull request event starts the workflow only if that file is there (not checked: whether GitHub uses the pull request's own commit or its test merge). Use a pull request opened after #249.
- Needs you: the dispatcher or the owner adds the label `owner` to an issue or a pull request that has an open ask. A task session does not add it. The label `owner` is valid only with a `## Blocked on you` comment or an `Owner decision:` pull request body. It comes off when Shaked has decided or the item is closed.
- Cleanup review: add the label `cleanup-pr` to a pull request. The label workflow must be in the default branch (it runs the script from there). A PR whose first body line starts with `Summary:` shows that line.
- Production: merge a change that creates a production deployment. The message comes from the smoke test that runs after that deployment. A docs-only merge sends nothing.

Use only a pull request that is still open and that you want to test with.

## If no message arrives

Open the Actions run. The step log is the proof. A green check does not prove a message was sent, because the steps never fail the job.

- Production kinds: workflow "Smoke test (deployed)", job "Smoke test", step "Telegram: production is live and tested" or "Telegram: production smoke failed".
- Label kinds: workflow "Notify labels (Telegram)", job "Telegram label notice", step "Send the label notice".
- Speed kind, manual: workflow "Speed metrics", job "Speed metrics", step "Measure the last merged pull requests".
- Speed kind, per merge: the same workflow, step "Measure the merge" (it needs the two Telegram secrets, and `issues: write` for the gate issue).

Read the last line of the step:

- `notify skipped: no Telegram secrets`: one of the two secrets is missing, or its name is wrong. Check both names in the secrets page.
- `notify skipped: no open ask`, `label removed`, `parked`, `closed`, `answered`, `already announced`: the owner label was added but nothing is needed from the owner now (see below). `notify skipped: could not read the item`: the REST read failed; nothing is sent.
- `notify skipped: this label event sends nothing`: `try-preview` was added to an issue, or the account that added the label is not the repository owner. (Other labels do not start this job at all.)
- `notify failed: HTTP 400`: Telegram refused the chat. The usual cause is that the bot was not started in the chat (press Start in the bot), or the chat id is wrong. This was the cause at the first setup on 2026-11-19.
- `notify failed: <error name>`: the request did not reach Telegram. Run again later. Not checked further.
- `notify sent`: Telegram accepted the message. If it is still not in the chat, check the chat and the bot. Not checked further.

The label check: it is not known yet whether a label that an agent adds comes from the owner's account. The first `try-preview` message will show it. If the log says "sends nothing" for an agent's label, that is the reason.

## Ideas for later (not in the code)

- Link preview options. The code asks for link previews (`disable_web_page_preview` is false). The newer `link_preview_options` setting is not used. Not checked.
- A passed count ("N/N passed") in the production message.
- A line in the try-preview message that says what to try.
