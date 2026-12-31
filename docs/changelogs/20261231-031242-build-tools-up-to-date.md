# Build tools are up to date

- The tools that build the app use the latest safe versions of two file search packages.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1199

## Technical details

The override of `glob` for `workbox-build` goes from 14.0.9 to 15.0.20, and `minimatch` from 11.0.18 to 11.0.31. Both are used only at build time. Dependabot could not do it, because the override held the old version.
