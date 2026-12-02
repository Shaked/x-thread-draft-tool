# Editing one post of a damaged draft answers 404, not 500

- Changing one post's text on a draft whose saved post list is damaged now answers "Post not found" and saves nothing, instead of an error.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/issues/710

## Technical details

`server/routes/drafts.js` (`patchPostText`) guards each `jsonb_array_elements(posts)` with the migration 015 form and checks `Array.isArray` before `findIndex`. Test: `tests/api/drafts-read-embeds.test.js` (#710).
