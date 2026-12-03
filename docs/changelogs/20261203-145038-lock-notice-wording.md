# The incomplete-cleanup notice says "old copies" after an unlock

- After an unlock, the leftover image copies are sealed, not readable, so the notice now says "old image copies" (English and Hebrew). After a lock it still says "readable image copies".
- The server's notice text and the API doc say "Some old image copies of this draft may remain".
- A unit test covers the Hebrew unlock message next to the English one.
- Text only: nothing is deleted differently, and the answer fields (`cleanup_incomplete`, `notice`) are unchanged.

Area: Drafts
Screenshot: not needed, the change is wording and a unit test
Link: https://github.com/Shaked/x-thread-draft-tool/issues/740
