# Offline score for finding MCP tools

- A new offline test scores which MCP tool a keyword match ranks first for 13 intents, in English and Hebrew.
- It needs no model, no network and no money, and a test fails if a score drops below its recorded floor.
- It also notes what each AI app shows; only Claude's interactive views are sourced, the rest is marked not checked.
- No product code changed.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/308

## Technical details

# Offline MCP tool-discovery score (English and Hebrew)
- New `tests/eval/discovery/` scores which tool each of 13 intents' English and Hebrew phrases would pick, offline and deterministic, with floors in `baseline.json`; `tests/api/mcp-discovery.test.js` fails on any drop.
- `clients.json` records what each AI app shows; only Claude's interactive views are sourced, every other fact is "not checked".
- No product code changed. Method and rules: `docs/architecture/mcp-discovery.md`.
