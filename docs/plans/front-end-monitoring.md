# Front-end monitoring: errors, speed and visits

Shaked, 2026-12-23: add front-end logs with a service that is free for our use, with Sentry and PostHog together; errors
and speed go to Sentry. It answers questions such as why the Reload notice showed on a phone. Session recordings and click
capture stay off.

## What is sent
- **Sentry** (organization `shakeds`, project `x-thread-draft-tool`): errors the app did not catch, and the timing of one
  page load in ten in production (all of them on preview). Nothing goes out for a page load that is not timed and has no
  error, and nothing about the device beyond the browser's own name for itself.
- **PostHog** (project 839376, US): page visits in production, without cookies or browser storage.
- **PostHog, from the server**: each tool call and tool list of an AI app (Shaked, 2026-12-25), as `$mcp_tool_call` and
  `$mcp_tools_list`: the tool, the kind of AI app, the time, whether it failed and the kind of failure, and the estimated
  tokens in and out. `server/metrics/posthog.js` builds the event from those fields only, so PostHog's own MCP library,
  which also sends arguments, answers and the reason for a call, is not used. Each call has its own random id: nothing
  joins two calls or names a person.
- **Failed starts** go to Sentry from the try that worked, once it has stayed open for 10 s: how many failed (10 means 10 or more), and for each one `script` (the main file did not
  load), `empty` (nothing drawn 5 s after the page load) or `stopped` (an error stopped the running app, or an admin page did not load), with `-saved` when
  the app came from the copy on the device and `-offline`. Three or more are an error, fewer a warning. A tab
  closed before that, or one where the app never opens, reports no failed starts; an error that stops the app is reported by
  itself, for the first three tries.
- **Never**: draft text, titles, ids, share tokens, the key after `#`, account data. `src/utils/monitoringScrub.js` rebuilds
  every report from a list of allowed fields, so a new field in an SDK is dropped until someone adds it there. An error
  message is sent only when it matches a sentence that the browser or React writes; `JSON.parse`, for one, quotes its input.
  A stack repeats the message, so its lines are checked too.
- A new page or API address needs its fixed words in `WORDS` (`monitoringScrub.js`), or they show as `:id`.

## How it works
- `src/utils/monitoring.js` starts after the page has loaded and only on the two deployed hosts. It keeps errors from
  before that and hands them over. `src/utils/monitoringClients.js` holds both SDKs in their own file. The
  service worker saves it only if it can (`public/sw-keep-assets.js`): a blocker that stops it must not stop the service worker.
- The addresses in `.env.production` are public: they accept reports and read nothing. The build copies the PostHog one to
  `server/generated/posthog.js` for the server, in a production build only, so that tests send nothing.
- Source maps are public, like this repository. Sentry reads them from the site, so no upload and no secret is needed.
- To try it locally: `VITE_MONITORING_ENV=test npm run build && npx vite preview`. The reports go to the environment `test`.

## Tasks
- Task 1: Sentry and PostHog in the app, source maps, the privacy page.
- Task 2: report a start that failed, from the recovery script in `index.html` and from `RootBoundary`.
- Task 3: after each production deployment, the session that merged reads the new Sentry issues and fixes them (`.claude/skills/sentry-triage/SKILL.md`).
- Task 4: send the tool calls of AI apps to PostHog, with their size in tokens. It replaces the tracking issue #1045.
