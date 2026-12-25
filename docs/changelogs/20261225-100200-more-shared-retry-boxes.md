# The "Try again" box is the same everywhere in admin

- Four more admin screens and the list of share link viewers now use the shared "Try again" box. It looks and works as before.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1096

## Technical details

Weekly cleanup (#1094). `AdminUserPage`, `AdminKeysPage`, `EncryptionOverview`, `DeliverySection` and `ShareViewersPanel` wrote out the box
that `src/ui/RetryBanner.jsx` holds since #1037. `tests/unit/adminRetry.test.jsx` now presses "Try again" on the four admin ones.

Screenshot: img/20261225-100200-more-shared-retry-boxes.png

The picture is the encryption keys page on the local app, with its request made to fail.
