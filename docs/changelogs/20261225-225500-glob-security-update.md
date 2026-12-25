# The build tools no longer use a package with known security holes

- A package that only the build uses is updated to a version without its known security holes. Nothing changes in the app.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1114

## Technical details

- `workbox-build` (from `vite-plugin-pwa`) asks for `glob` 11, whose `minimatch` 10 has two open advisories, so Dependabot's security update failed on `main`.
- `package.json` overrides `glob` to 14.0.9 for `workbox-build` only. Remove the override when `workbox-build` asks for `glob` 14 or newer.
- `npm audit` finds 0 vulnerabilities. The service worker caches the same 39 files as before.
