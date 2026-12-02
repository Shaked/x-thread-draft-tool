# Telegram messages for cleanup reviews

- When the owner labels a pull request cleanup-pr, Telegram now sends a Cleanup review message with the title and a link.
- It adds the description's first line when it starts with Summary:.
- The message sent when a cleanup issue is opened now uses the same layout.
- The Telegram guide now lists five message kinds.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/264

## Technical details

Telegram: cleanup review messages (#258, task C3). A PR labelled `cleanup-pr` by the owner sends a "Cleanup review" message (PR title, PR link, first Summary line); the daily cleanup issue sends "Cleanup review started" through the same template.
