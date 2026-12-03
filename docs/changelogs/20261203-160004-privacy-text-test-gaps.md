# Privacy wording check catches more phrasings

- The check that guards privacy wording now catches more ways of saying "cannot read" and "100 percent", and a comment can no longer hide a stray line.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PENDING

## Technical details

`tests/api/privacy-text.test.js` (issue #741) closes four gaps that a reviewer proved with a mutation:

- `server/mcp/prompts.js`: the count of "cannot read" lines inside `IF_LOCKED` uses the same comment filter as the rest of the file.
- `server/openapi.js`: an allowed "this text is not covered by cannot read" line may say the saying phrase once, so a second claim on it fails.
- Comment filter: a Markdown `*` bullet in a template string is not a comment. Block comments (`/* ... */`, JSDoc) are tracked.
- Wording: "can not read", "unable to read", "100-percent" and Hebrew "100 אחוז" next to a claim word fail. CSS "100%" still passes.

The comment above `EXTRA_TEXT` now names all three files (`server/share/views.js`, `server/openapi.js`, `public/llms.txt`).
No source file, limit or other test changed. Run: `npx vitest run tests/api/privacy-text.test.js`.
