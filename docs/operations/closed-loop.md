# Closed loops

Which check goes the whole way a user goes, for each feature. The method is the `closed-loop` skill of `contract-tests@shaked-plugins`
(the shared stack, Shaked/ai). A new feature adds its row in the same pull request.

- **Stand-in:** the real browser or a scripted client, the real API on a local database, stand-ins only for outside services. Every pull request.
- **Real:** nothing stood in for the part named. When it runs is in the cell.
- **Not verified:** no check exists. A report about that part says so.

| Feature | Stand-in | Real | Not verified |
|---|---|---|---|
| Drafts: create, edit, duplicate, export, share links | `tests/e2e/*.spec.ts` and `tests/api/` | `scripts/smoke.mjs` on the deployed API after every deployment (`smoke-deployed.yml`), as the CI account | The editor in a browser on the deployed app |
| Images | `tests/e2e/image-upload.spec.ts` skips without a deployment; `tests/api/` with a mocked store | `ui-image-upload.yml`: a browser on each preview deployment uploads one image | The same on production |
| AI apps (the connector) | `tests/api/mcp-contract.test.js` with scripted clients; `tests/e2e/mcp-*.spec.ts` for the cards | `smoke.mjs`: discovery and the refusal without a token, on the deployed app | A real Claude, ChatGPT or Grok: `docs/operations/manual-tests.md` |
| Writing rules: Check rules, Judge and what the panel shows | `tests/e2e/writing-rules.spec.ts`: the panel is held to `GET /drafts/:id/rule-check` after each step, with a stand-in Jev that passes, fails and is not sure | `rule-check-real-jev.yml`: the same test with the real Jev, on `main` after a merge that touches it, on Mondays and by hand; the API runs in the job. `scripts/smoke.mjs`, step "rule check": after every deployment the deployed API asks the real Jev about the smoke draft and reads the stored answers again | The panel in a browser on the deployed app. Whether Jev's answers are right: "Judge examples" scores them, a person agrees or not |
| Sign-in with GitHub | `tests/e2e/sign-in-*.spec.ts` (how GitHub is stood in there: not checked) | | A real GitHub sign-in on the deployed app |

Rows written on 2026-12-24 from the test files and workflows. A cell that names no file was not checked that day.
