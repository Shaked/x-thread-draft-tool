# AI apps read less after each new draft

- When an AI app creates, copies or restores a draft, the answer leaves out details that say nothing.
- In a test with 20 posts, the list of posts in the answer was about a fifth shorter.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1026

## Technical details

Implements #1021 Task 3. In the JSON of every write, a post has no `remaining` (280 minus `chars`), and has `over_limit` and `image_count` only when they are true or above 0. `_meta`, `get_draft_outline` and the REST API keep every field.

Screenshot: not needed, the cards draw from `_meta`, which did not change.
