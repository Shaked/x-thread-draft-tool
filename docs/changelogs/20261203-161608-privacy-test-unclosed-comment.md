# Privacy wording test checks lines after a stray comment start

- The test that guards privacy wording now reads template text correctly. A comment start inside a template string no longer hides the lines after it.
- Test-only change. No limit was raised and no check was removed.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/751
