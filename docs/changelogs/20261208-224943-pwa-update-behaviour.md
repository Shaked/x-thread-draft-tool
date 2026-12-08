# The installed app keeps one update behaviour

- A new version of the app takes over at once, as before, and the page you are on is not reloaded by itself.
- The new version shows the next time you open the app, or when you tap Reload on the About page.
- Only code comments changed: they now say this the same way in both places.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/936

## Technical details

Screenshot: not needed, no screen changed.

- `vite.config.js` and `src/main.jsx`: comments only. Kept today's behaviour (`skipWaiting` and `clientsClaim` on, `registerType: 'prompt'`, no `onNeedRefresh`) because stale tabs stay on old builds without it, and an automatic reload could lose typing.
