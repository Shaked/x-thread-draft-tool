# Stack plugins moved to newer versions

- Four stack plugins move to newer versions, and the reply and owner-message workflows use the new ones.
- The board plugin stays on its current version on purpose: its newer version refuses a public repository without a private tracker.
- Nothing changes on screen, and no setting, deploy or permission changes.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1011

## Technical details

The stack versions in the stack settings file are now shaked-stack 0.9.2, templated-responses 0.1.6, owner-updates 0.2.1 and pr-workflow 0.4.0.
Each tag was checked to exist in the plugin repository.
dispatcher-board stays at 0.16.1. Version 0.18.3 runs a public-tracker check in poll.sh that stops the board poll with ERR:public-tracker here.
Eleven workflow pins follow: owner-updates-v0.2.1 in eight workflows and templated-responses-v0.1.6 in three.
The janitor workflow pin is a commit id and stays as it is.
Three unit tests and two docs notes now name the new tags.
Neon, Vercel, deploy settings and permissions are untouched.
