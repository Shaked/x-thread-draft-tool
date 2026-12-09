# The installed app keeps one update behaviour

- A new version of the app takes over at once, as before.
- The first time you open the app after a deploy, you may still see the old version; the next time you open it, you get the new one.
- A page that was already open reloads itself once, when a later update check finds the new version; Reload on the About page does it on request.
- Only code comments changed: they now say this the same way in both places.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/936

## Technical details

Screenshot: not needed, no screen changed.

- `vite.config.js` and `src/main.jsx`: comments only. Kept today's behaviour (`skipWaiting` and `clientsClaim` on, `registerType: 'prompt'`, no `onNeedRefresh`) because stale tabs stay on old builds without it, and changing when open pages reload is for the owner.
