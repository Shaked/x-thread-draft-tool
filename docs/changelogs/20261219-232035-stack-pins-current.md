# Stack versions brought up to date

- The stack's plugins now run their latest versions, so the reply rules and owner messages use the current code.
- Nothing changes on screen, and no setting, deploy or permission changes.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1011

## Technical details

The stack versions in the stack settings file are now shaked-stack 0.9.2, dispatcher-board 0.18.3,
templated-responses 0.1.6, owner-updates 0.2.1 and pr-workflow 0.4.0. Each tag was checked to exist in the plugin repository.
Eleven workflow pins follow: owner-updates-v0.2.1 in eight workflows and templated-responses-v0.1.6 in three.
The janitor workflow pin is a commit id and stays as it is.
Three unit tests and two docs notes now name the new tags.
Dispatcher-board hourly-poll pins, Neon, Vercel, deploy settings and permissions are untouched.
