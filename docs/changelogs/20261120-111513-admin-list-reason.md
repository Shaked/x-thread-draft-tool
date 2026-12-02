# Log shows why admin tools were hidden

- Each time an AI app asks for the tool list, the server now logs whether it got the admin list and, if not, the first reason by name.
- The log line has no id, token, login or address. Who sees admin tools stays the same.
- The server discover request now shows by name in the request timing log, not as other.
- The admin guide explains how to read the line.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/272

## Technical details

Log why each MCP tools/list was or was not the admin list (reason by name); log server/discover by name. Docs: how to read it (#271).
