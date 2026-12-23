# The preview site shows the newest version

- The preview site now moves to each new version of the app by itself, so it no longer shows an old screen.
- Signing in with GitHub on the preview uses the current sign-in.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1003

## Technical details

New `.github/workflows/stable-preview.yml`: after each push to `main` it fast-forwards `claude/lucid-sagan-bbciuo`, the branch the preview domain is attached to, and Vercel's GitHub app deploys it. Run by hand with `ref` to show a pull request's head, or `main` to bring main back.
