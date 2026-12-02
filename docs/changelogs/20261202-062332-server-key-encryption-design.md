# Design note for encrypting draft text with a server key

- A design note, kept in its task issue, explains how the server will encrypt draft text: one main key per environment locks one key per user.
- Changing the main key re-locks only the user keys, so no draft is encrypted again.
- It lists what is encrypted, what the server still reads, what can go wrong, the owner's exact steps and the tests.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/664
