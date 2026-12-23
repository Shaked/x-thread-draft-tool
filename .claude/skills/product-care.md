---
name: product-care
description: What agents must care about for this product (AI app clients, MCP protocol versions, X text rules, platform and checks), with a source and a last-checked date for each fact. The weekly improvement review updates it. Read it before a weekly review, or before changing MCP, client text or platform settings.
---

# Skill: Product care (what to watch for this product)

Every fact has a source and a date. A fact with no check says `not checked`. Do not state a fact as
true unless you read its source in this run. The weekly review updates this file (rules in
`docs/operations/weekly-review.md`).

Format of a fact: **claim** (source, last checked YYYY-MM-DD or `not checked`).

## Clients

The machine copy is `tests/eval/discovery/clients.json` (task #278). Keep the two the same. The
table lists what each AI app shows or reads. `true` or `false` only with a source that was read.

| Client | Reads instructions | Shows prompts | Reads resources | Renders UI views | Reads tool title |
|---|---|---|---|---|---|
| Claude.ai | not checked | not checked | not checked | true (https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp, checked 2026-12-01) | not checked |
| Claude Desktop | not checked | not checked | not checked | not checked | not checked |
| ChatGPT | not checked | not checked | not checked | true (https://github.com/Shaked/x-thread-draft-tool/issues/357, checked 2026-11-21) | not checked |
| Grok | not checked | not checked | not checked | not checked | not checked |
| Claude Code | true (https://code.claude.com/docs/en/mcp, checked 2026-12-01) | true (https://code.claude.com/docs/en/mcp, checked 2026-12-01) | true (https://code.claude.com/docs/en/mcp, checked 2026-12-01) | not checked | not checked |
| Codex | not checked | not checked | not checked | not checked | not checked |
| Generic | not checked | not checked | not checked | not checked | not checked |

Languages: English and Hebrew (`languages` in `clients.json`). Slash commands for the tools and the
connector must match across every client (Shaked, 2026-11-20, #273).

## Protocols

- `SUPPORTED_VERSIONS` in `server/mcp/server.js`: the latest is `2026-07-28`, then `2025-11-25`,
  `2025-06-18`, `2025-03-26` (repo file, checked 2026-12-07).
- Pins in `package.json`: `@modelcontextprotocol/ext-apps` 1.7.5 and `@modelcontextprotocol/sdk`
  1.32.2 (repo file, checked 2026-12-07). On npm, `ext-apps` latest is 2.0.4 and `sdk` latest is 1.32.2
  (`npm view`, checked 2026-12-07). Moving `ext-apps` to 2.x is a major bump: a PR that waits for Shaked: say so in the Handoff; the dispatcher or Shaked adds the label `owner`.
- Pin `@vercel/functions` 3.12.2 in `package.json` (repo file, checked 2026-12-23); npm latest was 4.0.1, a major, on 2026-12-14 (weekly review).
  `scripts/weekly-review-check.mjs` reports this pin too.
- Schema fixtures in `tests/api/fixtures/mcp-schema/`: `2025-11-25.schema.json` and
  `2026-07-28.schema.json` (repo, checked 2026-12-07).
- The MCP specification itself: https://modelcontextprotocol.io/specification (not checked; the host did not resolve
  from the run's container on 2026-12-01 and again on 2026-12-07).

## Formats

- X text: 280 characters per post, from `src/utils/threadSplitter.js`; the weights are in
  `src/utils/xLength.js` (repo files, checked 2026-12-07). The X rules themselves: not checked.
- Images: at most 4 per post, `MAX_IMAGES` in `server/routes/draft-edits.js` (repo, checked 2026-12-07).
- Hebrew rules: `server/mcp/language.js` (repo, checked 2026-12-07).
- Changelog entries: the app cuts the title and first three lines at 280 characters
  (`docs/operations/changelog.md`, checked 2026-12-07).

## Platform

- CI Node version: `node-version: 24` in all 13 workflows that set up Node (repo, checked 2026-12-18; `plugin-cli.yml` used 22
  until it was deleted in #972 part c2; the move from 20 to 24 merged in PR 649). `package.json` has no `engines` field
  (repo, checked 2026-12-07).
- Vercel runtime version: the project setting is Node `24.x` (Vercel API, project `x-thread-draft-tool`, checked 2026-12-07).
  CI and production now run the same major, 24. Moving CI to another major is a change to a gate: a PR that waits for
  Shaked: say so in the Handoff; the dispatcher or Shaked adds the label `owner`.
- Node versions Vercel offers: 26.x (default for new projects), 24.x and 22.x; 20.x is not listed
  (https://vercel.com/docs/functions/runtimes/node-js/node-js-versions, checked 2026-12-07).
- Newest Node LTS: 26 (v26.14.0, LTS name Lithium, https://nodejs.org/dist/index.json, checked 2026-12-07).
  CI and Vercel run 24, one LTS behind; Vercel offers 26 (same sources, checked 2026-12-07).
- Neon Postgres: no fact recorded. Source to read: https://neon.com/docs (the page answered on 2026-12-07; no fact taken from it).
- Vercel Blob: no fact recorded. Source to read: https://vercel.com/docs/vercel-blob (the page answered on 2026-12-07;
  no fact taken from it).
- Telegram Bot API: not checked. Source to read: https://core.telegram.org/bots/api (not checked; the host did not
  resolve from the run's container on 2026-12-01 and again on 2026-12-07). `scripts/weekly-review-check.mjs` reported 10.5
  (not checked).

## Checks

- Discovery evaluation, English and Hebrew: `tests/eval/discovery/` (task #278; repo, checked 2026-12-07).
- Dependency audit: `npm audit` (command; the result is checked only when the weekly run runs it). On 2026-12-07:
  critical 0, high 0, moderate 4 (`glob`, `minimatch`, `workbox-build` and `vite-plugin-pwa`, one chain), low 0
  (command, checked 2026-12-07). The only fix npm offers is `npm audit fix --force`, which installs `vite-plugin-pwa` 1.1.0, a major
  downgrade from the pinned 2.0.0: a PR that waits for Shaked. The `terser` advisory of 2026-12-01 is gone after PR 650 (command, checked 2026-12-07).
- Writing skills: `claude plugin list` shows `pstack@cursor-plugins` 0.15.51, enabled (in the run's container; command, checked 2026-12-07).
- Smoke test after a deploy: `scripts/smoke.mjs` (repo, checked 2026-12-07).

## How to update this skill

- The weekly run edits only facts it checked in that run. Next to each changed fact it writes the
  source and today's date.
- A fact it could not check stays `not checked`. It never writes a fact from memory.
- Keep the Clients table the same as `tests/eval/discovery/clients.json`.
