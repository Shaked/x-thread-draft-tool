# Admin tools (owner only)

Who this is for: the owner, and agents that work for the owner. This page is not served by the app and is not linked from `public/llms.txt`, `docs/agents/*` or the skill text. Plan and history: issue #117 (epic), #171 to #205 (tasks A1 to A10).

## Who is admin, and where that is set

- Admin is one GitHub numeric id: `960015` (github.com/Shaked). It is in `server/admin/identity.js` as `ADMIN_GITHUB_IDS`. A login is never used, because a login can be renamed. `tests/api/admin-identity.test.js` pins the list.
- Who is admin is decided only in `server/admin/role.js`. `tests/api/admin-role-arch.test.js` fails if any other module decides it.
- No environment variable adds an admin. `ADMIN_DISABLED=1` only turns admin off. The value is read on every check. Set it in the Vercel environment and make a new deploy so the change is live (how Vercel applies env changes: not checked here).
- The admin account and the CI identity (`ci-smoke`) can never be suspended or deleted. This is enforced in code and in SQL, and does not depend on `ADMIN_DISABLED`.
- Any AI app you connect while signed in as the owner can hold admin tools. No list of app addresses is kept, and no code or time limit is used.

## How to get admin tools

Admin follows your GitHub identity and nothing else. There is no code, no box, no time limit and no extra approval.

1. Sign in to X Thread Draft Tool with GitHub as `Shaked` (github id 960015).
2. In your AI app (Claude, ChatGPT, Grok or a command-line app), connect X Thread Draft Tool through its MCP connector as usual and approve it. The approval page shows "You are the admin" and the address of the app. This line only informs you: admin comes from your identity, not from this page. Check that the address is your own app.
3. The admin tools appear in that connection's tool list. To check, ask the app to run `admin_status`.

Rules that come from the code:

- Any MCP connection (OAuth token for the MCP address) of GitHub id 960015 gets the admin tools. Other users never get them, and the REST API and device tokens never do.
- The AI app keeps its own saved copy of the tool list. After you first connect, refresh the connector's tool list in the app, or delete and re-add the connector, so it asks the server again. If the list is still missing admin tools after that, read the production runtime log: each `tools/list` writes `[mcp] tools/list admin_list=true`, or `admin_list=false reason=<via|resource|flag|disabled|gh>` (the first condition that failed). No `tools/list` line after a connect means the app is still using its saved list and never asked.
- To end admin for one app, go to the Connected apps list on `/settings/apps` and revoke the app. A revoked connection stops working.
- `ADMIN_DISABLED=1` in the environment turns admin off for everyone, including you. It is read on every check, so a new deploy is needed for a change to apply.
- Any app you approve while signed in as you can use admin tools, with no time limit. Approve only apps you started yourself, and revoke apps you no longer use.
- The consent page names the app's own site (the host of its client_id), and says in bold when the return address is not on that site or on this computer (localhost or 127.0.0.1). Do not approve then. A registered app names no site, so the page says that instead.

The browser app shows who is admin from `GET /api/auth/me`: `user.role` is `admin` or `user` for a browser session (#282, `roleOf` in `role.js`). The badge and the one "Admin" link to `/admin` in the app menu show only for `admin` (#551). An API token caller gets no `role`, and `ADMIN_DISABLED=1` gives `user`.

The changelog (`GET /api/changelog`, the `/admin/changelog` page and the `changelog` key of `app_version`) is admin only: `requireAdminUser` in `server/admin/guard.js` calls `roleOf` in `role.js`; everyone else gets the 404 of an unknown path (#368). The old `/changelog` page address redirects the admin to `/admin/changelog` (#484).

The one access test is `tests/api/admin-access.test.js` (routes, MCP tools, bundle and text) with `tests/unit/admin-access-pages.test.jsx` (pages). It lists every admin route, tool and page from code and fails when a new one has no row. Add the row when you add the route, tool or page (#485).

## The fifteen tools

The admin connection sees the fifteen admin tools below. Nobody else sees any of them.

| Tool | Arguments | REST route |
|---|---|---|
| `admin_status` | none | `GET /api/admin/status` |
| `admin_list_users` | `limit` (1 to 100, default 50), `cursor`, `q` (login prefix), `status` (`all`, `active`, `suspended`) | `GET /api/admin/users` |
| `admin_get_user` | `id` (user UUID from `admin_list_users`) | `GET /api/admin/users/:id` |
| `admin_stats` | none | `GET /api/admin/stats` |
| `admin_audit_log` | `limit` (1 to 100, default 50), `before` (ISO time) | `GET /api/admin/audit` |
| `admin_metrics` | `window` (`1h`, `24h`, `7d`, `30d`, `90d`, `400d`; default `24h`), `by` (`route`, `op`, `caller`, `all`, `total`; default `route`), `route` (a route of the app or `unmatched`) | `GET /api/admin/metrics` |
| `admin_metrics_series` | `name` (`requests`, `errors_5xx`, `errors_4xx`, `rate_limited`, `cold_starts`, `p50`, `p95`, `p99`, or one `metrics_product_daily` column), `window` (`24h`, `7d`, `30d`, `90d`, `400d`; default `7d`), `route` (request series only) | `GET /api/admin/metrics/series` |
| `admin_metrics_summary` | `window` (`24h` or `7d`; default `24h`), `repo` (a listed repo; default the app repo) | `GET /api/admin/metrics/summary` |
| `admin_metrics_events` | `source`, `kind`, `status`, `name`, `since` (ISO time), `limit` (1 to 100, default 50) | `GET /api/admin/metrics/events` |
| `admin_list_flags` | none | `GET /api/admin/flags` |
| `admin_set_flag` | `flag` (`look`, `components`, `share_views`, `encryption`, `header`, `marks`, `mark_brush`, `slim_header`, `writing_rules` or `mcp_write_card`), `value` (one the flag allows); this account only, audited, no confirm token | `POST /api/admin/flags` |
| `admin_encryption_stats` | none; counts only (per table: plain, sealed with the current key, sealed with an older key, with a plain backup, with a restored backup that still holds plain text; per user and in total, with each account's mode) | `GET /api/admin/encryption` |
| `admin_set_user_encryption` | `id` (user UUID), `value` (`shadow`, `no` or `yes`), `confirm_login` (the exact login, typed by you); at most 30 an hour; audited (`set_user_encryption`, with the old and the new value); marked destructive because `yes` deletes plain copies for good | `POST /api/admin/users/:id/encryption` |
| `admin_encrypt_drafts` | `mode` (`dry-run` default, `verify`, `apply`, `restore-plain`), `batch` (1 to 100), `offset` (0, then `next_offset`), `confirm_login` (your own login, typed by you; `apply` and `restore-plain` only); one bounded step per call; at most 120 writes an hour; audited (`encrypt_drafts`, counts only); marked destructive | `POST /api/admin/encryption/job` |
| `admin_suspend_user` | `id`, `confirm_login` (the exact login, typed by you), `reason` (optional, 200 characters) | `POST /api/admin/users/:id/suspend` |
| `admin_unsuspend_user` | `id`, `confirm_login` | `POST /api/admin/users/:id/unsuspend` |
| `admin_delete_user` | `id`, `dry_run` (default true), `confirm_token`, `confirm_login` | `POST /api/admin/users/:id/delete` |
| `admin_rewrap_user_keys` | `dry_run` (default true); counts only, never a key; audited (`rewrap_user_keys`) | `POST /api/admin/data-keys/rewrap` |

The "Delivery and CI" section of `/admin/metrics` (#452) shows the summary numbers and the events table. The CI finding of the summary carries `ci`: median and p90 CI time and flaky retries, with last week's values. A flaky retry is a run that passed on attempt 2 or later, so a manual re-run of a green run counts too. The events table leaves out production errors.

The REST routes are under `/api/admin/`. They answer 404 to everyone except the admin connection (MCP) and the owner's browser session (web, below), the same answer as an unknown path. The smoke test checks this on the deployed site (`PASS admin paths answer like an unknown path (404)`).

The answers hold account details and numbers only. They never hold draft text, token secrets, token hashes, client secrets or image URLs.

Limits, from `server/admin/limits.js`: suspend and unsuspend together, 30 actions per hour. Delete, 5 per hour. Each admin call counts once in the normal MCP rate row (120 calls per minute).

## The web surface (the owner's browser session, #283)

The `/api/admin/*` routes also answer the owner's browser session. All of these must hold, checked in this order, with no database query until the last:

1. The call is not an in-process MCP call.
2. The request has no `Authorization` header (so `xt_` tokens, OAuth `/api` tokens and the CI identity never pass).
3. The request has the header `x-xt-admin: 1`. A custom header forces a CORS preflight, which this API never allows, so a page on another site cannot send it. Cross-origin writes also get 403 from the router's Origin check.
4. The session cookie verifies (HS256, no audience, has a `jti`).
5. `roleOf` in `role.js` says admin for the GitHub id in the session. `ADMIN_DISABLED=1` turns this off too.
6. Then the one statement that checks revoked, suspended and exists.

The check is `realSession` in `server/session.js`, used only by `server/admin/guard.js`. It ignores view-as. Each web call adds 1 to the per-minute MCP count (120 a minute); past that the answer is 429. The router gate (`adminPathOpen`) is async and never counts. The per-tool route binding applies to MCP only. Web admin changes (any method but GET) need a browser sign-in from the last 7 days (`WEB_WRITE_MAX_AGE_SECONDS` in `server/admin/guard.js`; a refusal is 403 "Sign in again: ..." with the code `sign_in_again`). Reads are not limited. The owner set 7 days on 2026-11-26 (#552); it was 12 hours (O6). MCP has no such rule: the window applies to the web surface only, and the MCP tools keep their own confirm tokens.

When the web gets `sign_in_again`, the admin pages (`SignInAgain` in `src/components/admin/`, wired into `adminApi` in `src/utils/api.js`) open a dialog with one button. It opens `/api/auth/login?popup=1` in a pop-up; the callback sets the session and answers a page that closes the pop-up. The change is then repeated once by itself. If the pop-up is closed without signing in, nothing is saved and the page says "You did not sign in, so nothing changed." This holds for every admin write: flags, suspend, unsuspend and delete.

A delete confirm token is bound to its surface and its binding: the MCP grant on MCP, the browser session's `jti` on web (`bindOf` in `server/admin/confirm.js`). A token opens only on the surface that made it, and only in the session that made it. Another session's token, or a token from the other surface, answers 400 "confirm_token is not valid for this call. Run the dry run again."

The browser pages are under `/admin` (#285): `src/pages/admin/` is one lazy chunk that is never precached (`tests/unit/admin-bundle.test.js` checks it). `isAdmin` in `src/utils/currentUser.js` is the one place the browser reads the role; the server still decides.

## Suspend, unsuspend and delete in the browser (#287)

On `/admin/users/:id` the admin sees an Actions section (not for the protected accounts, the admin and CI, which show no buttons). It calls the same routes as the MCP tools, so the same rules hold: the typed login, the 10-minute wait, the confirm token, the 7-day sign-in rule (with the sign-in pop-up) and one audit row with `details.surface` `web`.

- **Suspend**: a dialog names the user id and what stops working. Type the login exactly to enable the button. The reason is optional (200 characters).
- **Unsuspend**: a dialog with the same typed login.
- **Delete user**: its button waits until 10 minutes after the suspension. Step 1 is the dry run (nothing is deleted): a dialog shows the counts, the user id and when the confirm token expires. Step 2: type the login, and the real call goes out with `confirm_token` and `confirm_login`. The token lives in page state only, never in storage.
- Every server refusal (403 protected, 409 wait or content changed, 429 limit) is shown with the server's own message.

## What a suspended user sees

- Every sign-in is refused. On the login page the user sees "This account is suspended." (`server/suspension.js`, `src/components/LoginPage.jsx`). The sign-in callback sends them to `/?suspended=1`, and they get no session cookie.
- Their tokens, connected apps and MCP calls stop working. MCP answers 403.
- Their share links answer 410.
- Their data is not deleted by suspension. `admin_unsuspend_user` restores them.

## How to delete a user (irreversible)

1. Suspend the user with `admin_suspend_user`. Type their exact login as `confirm_login`.
2. Wait 10 minutes. A delete before that answers 409 and shows the time when it is allowed.
3. Dry run: call `admin_delete_user` with `dry_run` true (the default). It shows the login and the counts, and gives a `confirm_token`. The token lasts 10 minutes and works only for this user and these counts.
4. Real run: call `admin_delete_user` with `dry_run` false, the `confirm_token`, and the login typed again as `confirm_login`.

What the server does, in order:

- It locks the user row and checks again that the user is still suspended, before any file is touched.
- It removes the user's image files under `drafts/<user id>/` only. It removes nothing else.
- Only when the file list is empty, it deletes the user in one database transaction. Everything of the user goes with it (cascade), and a `done` audit row is written in the same transaction.
- If a step fails, the user stays suspended and a `failed` audit row is written. Finish the job with a fresh dry run: the old `confirm_token` no longer works once the content has changed (409 "The content changed. Run the dry run again.").
- While a delete runs (up to 15 minutes), `admin_unsuspend_user` answers 409.

## How to rotate the draft master key (#756)

Draft text is sealed with one key per user; each user key is wrapped by a master key (`DRAFT_MASTER_KEY_<n>`, a Vercel variable). Production master keys live in Vercel only: not in GitHub, not in the repository (#771). Rotating re-wraps only the small user keys; no draft is re-encrypted. Only the owner makes, adds or removes a master value; the app never does.

1. On your own computer run `openssl rand -base64 32`. Save the value in your password manager as "x-thread draft master key 2" for that environment. Never paste it in chat, an issue or the repository.
2. Vercel: add `DRAFT_MASTER_KEY_<n+1>` (here `DRAFT_MASTER_KEY_2`, Sensitive on) for that environment. Keep `DRAFT_MASTER_KEY_1`.
3. Deploy. New user keys are now wrapped under master 2.
4. Admin → Encryption keys (`/admin/keys`): tap "Check what would move" (the dry run: counts only), then "Re-wrap N user keys". Or call `admin_rewrap_user_keys` with `dry_run` true, then false. It runs in batches of 500; a failed batch writes nothing and stops, and running it again is safe.
5. When the page says `DRAFT_MASTER_KEY_1` wraps no user key (admin status `removable_masters`), delete `DRAFT_MASTER_KEY_1` in Vercel and deploy.
6. Keep the old value in your password manager for at least 35 days, marked "retired": a database restore from before the rotation needs it.

The encrypt-existing-drafts job uses the same Vercel variables: it runs in the app (Encryption keys page, `admin_encrypt_drafts`), see [`encrypt-drafts.md`](./encrypt-drafts.md).

## Preview has its own master key (#770)

Preview never gets a Production master value. It has its own `DRAFT_MASTER_KEY_<n>` (now `DRAFT_MASTER_KEY_3`), and each Preview deploy starts from a copy of Production data, whose user keys are wrapped under Production's master.

- Only when `VERCEL_ENV` is `preview`: a user key wrapped under a master that Preview does not have is never opened. The user's next write makes a fresh user key (the next key number) under Preview's master, and the write is sealed with it. The smoke test passes this way.
- What Preview can read: drafts written on Preview. What it cannot read: the copied Production drafts. They answer "This draft could not be opened" (500), not a 503 for the whole app.
- Nothing is deleted: the old key rows, the old values and master 1's row in `data_key_masters` stay as they are.
- Production and local runs are unchanged: a missing master still fails closed with 503 "Drafts are briefly unavailable".
- Preview's master number must be one Production never uses. A Preview copy holds Production's stored fingerprints for Production's master numbers, so the same number with Preview's value fails closed. When Production rotates to that number, move Preview to a higher one. Preview's value comes from 1Password ([secrets.md](./secrets.md)); Production's lives only in Vercel ([#771 master keys only in Vercel](https://github.com/Shaked/x-thread-draft-tool/issues/771), decided 2026-12-04).

## The audit log

- Table `admin_audit` (migration `009_admin.sql`). It has no foreign keys on purpose, so a row outlives the user it is about.
- Each row keeps the admin's id and login, the action, the outcome (`started`, `done`, `failed`, `refused`), and the target's id, GitHub id and login.
- Every row has `details.surface`: `mcp` or `web`. The `details` field never holds a secret.
- Read it with `admin_audit_log`, newest first. The browser page is `/admin/audit` (#288): the same rows, 50 at a time; its action filter works on the rows already loaded.

## View as a user (web only)

- `POST /api/admin/view-as` with `{ user_id, reason }` (reason 3 to 200 characters) starts viewing the app as a user for 30 minutes. `DELETE /api/admin/view-as` ends it. Both need the admin web session; MCP has no tool for them (`WEB_ONLY_ADMIN_ROUTES` in `server/mcp/admin-tools.js`, each with its reason).
- A protected, suspended or missing user is refused (403, 409, 404) and a `refused` audit row is written. A start writes `view_as_start` with the reason and `expires_at`; an explicit end writes `view_as_end` (an expiry writes no row).
- The end is immediate: the claim carries the start row's id (`vid`), and the session check refuses a claim whose `vid` has a `view_as_end` row.
- At most 30 starts per hour per admin. While viewing, `GET /api/auth/me` returns `user.view_as`, `user.actor` and `user.role: 'admin'`. The admin cannot read drafts while viewing (owner decision).

## Scale note

The stats query (`GET /api/admin/stats`) is one statement of scalar subqueries, and the tables are small today. When `users` passes about 10 000 rows, add an index on `mcp_rate_limits(minute)` and on `users(created_at)` before the stats get slow.

## If something goes wrong

- A user was suspended by mistake: run `admin_unsuspend_user` with the same login. Nothing was deleted.
- A delete stopped in the middle: the user is still suspended. Run a fresh dry run, then the real delete with the new token. Each step is safe to repeat.
- `ADMIN_DISABLED=1` turns admin tools off. Set it in the environment and make a new deploy, so the server reads it.

## Request counts (metrics rollup, plan O2)

Each request adds one row to `metrics_hourly` in the database, after the answer is sent: the hour, the route
template (never a real path, id or token), the operation (an MCP method or `tool:<name>` for a known tool), the
caller (`web`, `token`, `ci` or `anon`; MCP calls by app family: `mcp:claude`, `mcp:chatgpt`, `mcp:grok`, `mcp:cli` or `mcp:other`) and status counts. Latency is kept as a fixed 65-counter histogram.

- A request that used no SQL (health, version, changelog, openapi) is held in memory and written with the next
  request on the same instance that does use the database. Pending counts are lost when the instance stops.
- The write starts one event-loop turn after the answer: the rows of requests that end in the same turn go in one
  insert, with the same sums (#893).
- An MCP call that answers also adds its size in estimated tokens (#1045): what the assistant wrote (the tool's arguments, without
  image bytes) and what it read (the text of the answer, the tool list or the server instructions; not the view data). Only the numbers are
  stored. `server/mcp/token-estimate.js` holds the formula. It compares tools; it is not a bill, because each AI app counts differently.
  Not counted: refused calls that end as a protocol error, and `structuredContent`, which some AI apps may also give their model.
- In production each tool call and tool list of an AI app also goes to PostHog (`server/metrics/posthog.js`), so its size can be followed over time there.
- `METRICS_DISABLED=1` turns the write and that report off. A failed write logs `[metrics] write failed` and never changes the answer.
- Read them on `/admin/metrics` or with `admin_metrics`. The tools `admin_metrics` and `admin_metrics_series` give the numbers of the REST
  answer without the empty ones: a 0 or a percentile with too few samples is left out, and a point is
  `[time, value]`, with the request count added for a percentile and the time it was read for a number like active users (#1045). Tokens by tool: `by=op`; by AI app: `by=caller`.
