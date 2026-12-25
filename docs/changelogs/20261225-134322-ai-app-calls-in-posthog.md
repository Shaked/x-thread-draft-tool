# The token use of AI apps is tracked in PostHog

- Each time an AI app uses a tool of this app, the server now sends PostHog the tool, the app, the size in tokens, the time and any failure.
- Your text, titles, ids and account are never sent. The privacy page says exactly what is.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1104
Use: Ask your AI app to list your drafts, wait 5 minutes, then open MCP analytics in PostHog.
Screenshot: not needed, one paragraph added to the privacy page

## Technical details

Implements docs/plans/front-end-monitoring.md Task 4. `afterRequest` (`server/metrics/record.js`) also calls `reportToolCall` (`server/metrics/posthog.js`), in production only, after the answer, with a 3 s limit; a failure logs one line and changes nothing. The event is built from an allowlist and carries a random id per call, no person profile and no location. PostHog's MCP library is not used, because it also records arguments, answers and the agent's stated reason. A production build writes the public address of `.env.production` to `server/generated/posthog.js`; every other build writes null, so tests send nothing. The leak scan reads the reports too. The app's own metrics stay as they were.
