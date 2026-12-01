# Thread view gets ChatGPT settings

- The views now send ChatGPT's widget content policy, naming the same image host and no new ones. This is not checked in ChatGPT.
- The thread view shows "Start of thread" and "End of thread", and follows the host's theme when ChatGPT provides one.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/239

## Technical details

# MCP views: ChatGPT widget keys, clear thread start and end, host theme (#238)

- Views send ChatGPT's `openai/widgetCSP` (the same image host), so images can load in ChatGPT.
- The thread view shows "Start of thread" and "End of thread", and follows the host's theme when ChatGPT provides one.
