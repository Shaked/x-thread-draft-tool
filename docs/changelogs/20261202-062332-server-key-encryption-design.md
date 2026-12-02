# Design note for server-key encryption of draft text

- New plan file `docs/plans/server-key-encryption.md` (#389): one master key per environment wraps one key per user, so rotation re-wraps user keys and re-encrypts no draft.
- It lists what is sealed, what the server still reads, failure cases, Shaked's exact steps, the tests the build needs and five owner questions with defaults.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/664
