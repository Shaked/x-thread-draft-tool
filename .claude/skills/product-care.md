---
name: product-care
description: What agents must care about for this product (AI app clients, MCP protocol versions, X text rules, platform and checks), with a source and a last-checked date for each fact. The weekly improvement review updates it. Read it before a weekly review, or before changing MCP, client text or platform settings.
---

# Skill: Product care (what to watch for this product)

Every fact has a source and a date. A fact with no check says `not checked`. Do not state a fact as
true unless you read its source in this run. The weekly review updates this file (rules in
`docs/operations/weekly-review.md`).

Format of a fact: **claim** (source, last checked YYYY-MM-DD or `not checked`).

[Weekly evidence and follow-up, 2026-12-29](../../docs/operations/weekly-review-2026-12-29.md) covers the [December 28 report](https://github.com/Shaked/x-thread-draft-tool/issues/1164). The dates below distinguish the repository, upstream documentation and live checks.

## Clients

The machine copy is `tests/eval/discovery/clients.json` (task #278). Keep the two the same. The
table lists what each AI app shows or reads. `true` or `false` only with a source that was read.

| Client | Reads instructions | Shows prompts | Reads resources | Renders UI views | Reads tool title |
|---|---|---|---|---|---|
| Claude.ai | not checked | not checked | not checked | true (https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp, checked 2026-12-29) | not checked |
| Claude Desktop | not checked | not checked | not checked | not checked | not checked |
| ChatGPT | not checked | not checked | not checked | true (https://github.com/Shaked/x-thread-draft-tool/issues/357, checked 2026-12-29) | not checked |
| Grok | not checked | not checked | not checked | not checked | not checked |
| Claude Code | true (https://code.claude.com/docs/en/mcp, checked 2026-12-29) | true (https://code.claude.com/docs/en/mcp, checked 2026-12-29) | true (https://code.claude.com/docs/en/mcp, checked 2026-12-29) | not checked | not checked |
| Codex | not checked | not checked | not checked | not checked | not checked |
| Generic | not checked | not checked | not checked | not checked | not checked |

The client table follows [clients.json](../../tests/eval/discovery/clients.json), checked 2026-12-29. The ChatGPT observation is from 2026-11-21. The source was reread on 2026-12-29. No live client sessions were run. See the [connection evidence](../../docs/operations/weekly-review-2026-12-29.md#client-evidence) before following the older ChatGPT or Grok setup text.

Languages are English and Hebrew (`languages` in `clients.json`, checked 2026-12-29). Slash commands for the tools and the connector must match across every client (Shaked, 2026-11-20, #273).

## Protocols and packages

- The [server](../../server/mcp/server.js) advertises `2026-07-28` and also accepts `2025-11-25`, `2025-06-18` and `2025-03-26`. The [schema fixtures](../../tests/api/fixtures/mcp-schema/) cover `2026-07-28` and `2025-11-25`. Repository checked 2026-12-29.
- The [MCP specification](https://modelcontextprotocol.io/specification) resolved to [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) on 2026-12-29.

| Package | [Manifest](../../package.json) and [lockfile](../../package-lock.json), checked 2026-12-29 | npm `latest`, checked 2026-12-29 |
| --- | --- | --- |
| `@modelcontextprotocol/ext-apps` | 2.2.0 | [2.2.0](https://registry.npmjs.org/@modelcontextprotocol%2Fext-apps/latest) |
| `@modelcontextprotocol/sdk` | 1.32.3 | [1.32.3](https://registry.npmjs.org/@modelcontextprotocol%2Fsdk/latest) |
| `@vercel/functions` | 4.0.5 | [4.0.8](https://registry.npmjs.org/@vercel%2Ffunctions/latest) |

Dependency changes of every size wait for Shaked under the [weekly rules](../../docs/operations/weekly-review.md). The [review](../../docs/operations/weekly-review-2026-12-29.md#dependency-decisions) tracks the Functions patch once.

## Formats

- The default post limit is 280 weighted characters. URLs count as 23. See [thread splitting](../../src/utils/threadSplitter.js), [weights](../../src/utils/xLength.js) and [X counting rules](https://docs.x.com/fundamentals/counting-characters), checked 2026-12-29.
- The app allows four images per post (`MAX_IMAGES` in [draft edits](../../server/routes/draft-edits.js), checked 2026-12-29).
- [MCP language checks](../../server/mcp/language.js) require normalized, well-formed server text and exclude invisible formatting characters. They leave draft text alone. Checked 2026-12-29.
- The changelog shows the title and first three lines, capped at 280 characters ([changelog guide](../../docs/operations/changelog.md), checked 2026-12-29).

## Platform

- Fifteen [workflow files](../../.github/workflows/) set `node-version: 24`. The [manifest](../../package.json) has no `engines` field. Repository checked 2026-12-29. A change to the CI major is a gate change and waits for Shaked.
- The project runtime is `not checked` this week. The Vercel project setting last read on 2026-12-07 was `24.x`. [Vercel’s supported versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) on 2026-12-29 were 26.x, 24.x and 22.x, with 26.x the default for new projects.
- The [Node release index](https://nodejs.org/dist/index.json) listed v26.15.1, Lithium, as the newest LTS release on 2026-12-29. On that date, Node 26.15.1 and 24.20.0 [handled one metrics fixture differently](../../docs/operations/weekly-review-2026-12-29.md#node-compatibility).
- Neon supports direct and pooled connections ([Neon connection guide](https://neon.com/docs/connect/connect-from-any-app), checked 2026-12-29). Vercel Blob supports private and public access ([Blob documentation](https://vercel.com/docs/vercel-blob), checked 2026-12-29). Live project settings are `not checked`.
- The latest [Telegram Bot API](https://core.telegram.org/bots/api) entry was 10.5, dated 2026-11-22, checked 2026-12-29.

## Checks

- [Discovery](../../tests/eval/discovery/) uses the English and Hebrew corpus. The [client matrix](../../docs/architecture/client-matrix.md) had 34 stale language rows on 2026-12-29 (`node tests/eval/client-matrix.mjs --stale`).
- `npm audit --json` reported zero findings across all severities on 2026-12-29. [The dependency review](../../docs/operations/weekly-review-2026-12-29.md#dependency-decisions) separates the installed tree from advisory checks for candidate versions.
- `claude plugin list --json` showed `pstack@shaked-ai-deps` enabled at `0.15.48+ai-deps.2613dbc5cbd55bf0` on this machine on 2026-12-29. That version is Shaked/ai-deps' build of `cursor/plugins` commit `b7b93c36`: the build's own fingerprint formula gives `2613dbc5cbd55bf0` for that pin (checked 2026-12-31). The [weekly guide](../../docs/operations/weekly-review.md) accepts it.
- The [deployment smoke workflow](../../.github/workflows/smoke-deployed.yml) uses [the smoke script](../../scripts/smoke.mjs), checked 2026-12-29.

## How to update this skill

- The weekly run edits only facts it checked in that run. Next to each changed fact it writes the
  source and today's date.
- A fact it could not check stays `not checked`. It never writes a fact from memory.
- Keep the Clients table the same as `tests/eval/discovery/clients.json`.
