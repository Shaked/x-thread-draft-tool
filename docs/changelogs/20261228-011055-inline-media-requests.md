# Combine media requests while reading

- Tap Image twice to ask for two pictures. Give each its own description or let the AI choose.
- Pick My posts and Embed together to ask the AI to find and quote one of your earlier posts.
- Open the request count to add details, change a diagram’s language and direction or clear one request.

Use: In mark mode, choose Image, Embed or Diagram under a post.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1157

## Technical details

Implements docs/plans/mark-media.md Task 2. Inline media actions use the existing mark routes. Retrying a create sends the original `request_id`. Only the request and draft IDs are kept for deduplication for the life of the draft, even when marker history is off. The marks list and bilingual `get_draft` output identify linked search and embed instructions.

Screenshot: ![Two image requests and a linked search and embed on a phone](img/20261228-011055-inline-media-requests.png)
