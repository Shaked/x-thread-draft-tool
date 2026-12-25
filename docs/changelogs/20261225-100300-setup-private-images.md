# The setup guide covers the private image store

- The guide for running your own copy now names both image stores and the setting each one needs, so adding images works from the start.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1097
Screenshot: not needed, only the setup guide and the README change

## Technical details

Weekly cleanup (#1094). New images go to a private Blob store since #387 (`server/blob.js`), but `SETUP.md` still named only the public one.
`README.md` no longer asks contributors to update `docs/plans/current.md`, which only says that it moved.
