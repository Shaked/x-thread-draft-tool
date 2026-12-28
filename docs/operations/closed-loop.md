# Closed loops

Which check goes the whole way a user goes, for each feature. The method is the `closed-loop` skill of `contract-tests@shaked-plugins`
(the shared stack, Shaked/ai). A new feature adds its row in the same pull request.

- **Stand-in:** the real browser or a scripted client, the real API on a local database, stand-ins only for outside services. Every pull request.
- **Real:** nothing stood in for the part named. When it runs is in the cell.
- **Not verified:** no check exists. A report about that part says so.

| Feature | Stand-in | Real | Not verified |
|---|---|---|---|
| Combine media requests in a draft | `tests/e2e/mark-media.spec.ts` uses Chromium, the built app and the local API. Only image delivery, the X widget and deliberate network failures are simulated. `tests/api/mark-targets.test.js` and `tests/api/mcp-mark-media.test.js` verify REST and bilingual MCP output on PGlite. | The browser sends the actual creation, edit, retry and clear requests. | Physical phones, X search, generated artwork and execution by an external AI client. |
| Drafts: create, edit, duplicate, export, share links | `tests/e2e/*.spec.ts` and `tests/api/` | `scripts/smoke.mjs` on the deployed API after every deployment (`smoke-deployed.yml`), as the CI account | The editor in a browser on the deployed app |
| Thread library and return position | `tests/e2e/thread-library.spec.ts` uses local sessions, Drafts and Published, opening by touch and keyboard, a stale delete and server duplication. It simulates the failed list response, a newly locked row and mark count. `tests/e2e/draft-marks.spec.ts` checks real counts at 320 and 390 px. | `tests/e2e/draft-list.spec.ts` uses the local app and API for publishing and deletion. | A browser on the deployed app and physical devices. |
| Images | `tests/e2e/image-upload.spec.ts` skips without a deployment; `tests/api/` with a mocked store | `ui-image-upload.yml`: a browser on each preview deployment uploads one image | The same on production |
| AI apps (the connector) | `tests/api/mcp-contract.test.js` with scripted clients; `tests/e2e/mcp-*.spec.ts` for the cards | `smoke.mjs`: discovery and the refusal without a token, on the deployed app | A real Claude, ChatGPT or Grok: `docs/operations/manual-tests.md` |
| Writing rules: Check rules, Judge and what the panel shows | `tests/e2e/writing-rules.spec.ts`: the panel is held to `GET /drafts/:id/rule-check` after each step, with a stand-in Jev that passes, fails and is not sure | `rule-check-real-jev.yml`: the same test with the real Jev, on `main` after a merge that touches it, on Mondays and by hand; the API runs in the job. `scripts/smoke.mjs`, step "rule check": after every deployment the deployed API asks the real Jev about the smoke draft and reads the stored answers again | The panel in a browser on the deployed app. Whether Jev's answers are right: "Judge examples" scores them, a person agrees or not |
| Writing rules: an AI app fixes and checks again until the draft passes or the preset's limit stops it | `tests/api/mcp-writing-rules.test.js`: `next`, `fixes_left` and the text of every step, over the MCP endpoint with real SQL | `npm run eval:rules`: a real Claude model gets one user message and the real MCP endpoint, and is graded by its tool calls and a last check of the draft; an agent session runs it before a change to this text, never CI | Grok, ChatGPT and claude.ai: they add their own system prompt, and no key for them is here. The deployed app |
| Sign-in with GitHub | `tests/e2e/sign-in-*.spec.ts` (how GitHub is stood in there: not checked) | | A real GitHub sign-in on the deployed app |
| Database connection: the server's certificate and host name are checked | `tests/api/database-tls.test.js`: the app in its own process saves and reads a draft over real TLS (PGlite answers the SQL), and refuses a wrong certificate before it sends the password | `scripts/smoke.mjs` after every deployment: drafts are saved and read in the real Neon database | That the deployed app refuses a wrong certificate, and that its log has no SSL warning: an agent reads the log after a merge (`observability.md`) |

Rows written on 2026-12-24 from the test files and workflows. A cell that names no file was not checked that day.
