# Keep images that a saved version still shows

- A photo removed from a draft stays in storage while an earlier saved version of that draft still shows it, so restoring that version does not show a broken picture.
- A photo that an earlier version of another draft still shows is kept when the draft using it is deleted or published.

Area: Drafts
Link: https://github.com/shaked/x-thread-draft-tool/pull/683

## Technical details

Revision bodies count as uses in the image lookup, in one statement; the draft's own history is ignored only when that draft is published or deleted.
