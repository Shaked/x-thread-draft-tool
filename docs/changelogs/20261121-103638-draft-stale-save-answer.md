# AI app writes can be refused when stale

- In the REST API, a save refused because the draft changed now also returns the current draft, so a client needs no extra read.
- MCP tools return only the current version.
- The MCP update draft tool takes an optional version, like update post. Remove image and add image from URL now send the version they read.
- A stale write that sends a version is refused with the current version, and nothing is written.
- The editor itself does not send a version yet, so it can still overwrite an AI edit.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/359

## Technical details

- A save refused because the draft changed since it was read (412) now also returns the current draft, so the editor and AI apps need no extra read (#354, #273 L1 a).
- MCP `update_draft` takes an optional `version` like `update_post`; `remove_image` and `add_image_from_url` send the version they read. A stale write is a tool error with the current version and writes nothing.
