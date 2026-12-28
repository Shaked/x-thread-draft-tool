# Clean up a stale sign-in lock once

- Commands waiting in the same process now share one check for a leftover refresh lock.
- A later command can continue without waiting for a guard left behind by an earlier check.

Area: Speed
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1159
Screenshot: not needed, this changes a command-line helper

## Technical details

A delayed waiter could take a replacement guard and restore it after its owner had already finished. The pending check is keyed by lock path and removed on both success and failure. Separate processes still use the existing file ownership checks. The expiry, wait limits and single-use refresh claim are unchanged.
