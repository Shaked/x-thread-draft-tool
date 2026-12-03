# AI app server can offer a thread view

- The AI app server now lists and reads one view, the thread view, next to its skill.
- No tool sends the view to a host yet, so no tool result and no visible behavior changes.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/217

## Technical details

# T1: MCP view plumbing and a thread view (dark, no tool uses it yet)

- The MCP server now lists and reads one `ui://` view, the thread view, next to the skill (`resources/list`, `resources/read`). Nothing sends it to a host yet: `tools/list` is unchanged, so this changes no tool result and no user-visible behaviour.
