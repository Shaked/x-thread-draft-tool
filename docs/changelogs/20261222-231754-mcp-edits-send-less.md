# AI apps read less after each edit

- When an AI app edits one post of a long draft, the answer describes only the post that changed. In a test with 20 posts it was about 85% shorter.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1024

## Technical details

Implements #1021 Task 1. The edit tools' `structuredContent.draft.posts` and first text part describe only the changed posts, with `posts_listed: "changed"`, `{}` for each other post (the view needs the full length) and the totals of the whole draft. `_meta` keeps the full outline and posts for the view. When the whole draft is shown, every post stays listed. Locked drafts still list every post.

Screenshot: not needed, the card draws the same: `tests/api/mcp-edit-result.test.js` compares it for each kind of edit.
