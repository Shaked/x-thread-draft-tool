# The Copy menu check no longer depends on X

- The check of the Copy menu on a phone gives the same answer each time, however fast X answers.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1202

## Technical details

The test in `tests/e2e/editor-posts.spec.ts` loaded two real posts from X. One that arrived between the scroll and the tap moved the button, so the menu opened on its other side. The test now blocks `platform.twitter.com`, as other tests do, and waits for both fallbacks before it measures. Its checks are the same. The app did not change.
