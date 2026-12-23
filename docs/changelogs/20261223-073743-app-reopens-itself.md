# The app opens again by itself

- After a new version, the app opens with no "could not load" notice and nothing to press.
- If something still stops it, it keeps trying by itself until it opens.

Area: App
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUM
Screenshot: not needed, the change is a notice that no longer appears

## Technical details

Cause, reproduced: two versions go live close together. A phone still installing the first asks for files the host no longer has, and the catch-all rewrite answered with `index.html` and a 200, so the service worker saved the page as the app's scripts. Missing `/assets` files are now a 404, so that install fails and the working version stays. `public/sw-keep-assets.js` keeps the old build's files for a week and never answers a page in place of a script. `xtRecover` (`index.html`) replaces the notice and the single retry; `RootBoundary` and the admin area use it. The emoji picker and tweet embed keep the inline Reload notice, because reloading an open editor by itself could lose text that is not saved yet.
