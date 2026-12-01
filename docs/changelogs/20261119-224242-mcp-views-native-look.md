# Thread view uses ChatGPT's own features

- In ChatGPT the thread view offers "Full screen" when ChatGPT offers it, and opens links with the openExternal function of ChatGPT when it is present.
- The view uses the host's theme and safe-area insets as CSS values. Insets from 0 to 96 px are rounded to whole numbers; others are ignored.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/245

## Technical details

# MCP thread view: Full screen, host links, theme and safe-area insets (#238)

- In ChatGPT the thread view offers "Full screen" when ChatGPT offers it, and opens links with ChatGPT's openExternal when present.
- The view takes the host's theme and safe-area insets (clamped to 0 to 96 px) as CSS values.
