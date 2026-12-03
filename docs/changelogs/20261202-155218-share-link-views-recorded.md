# Share links now log who opened them

- When the switch is on, opening a share link adds one entry for the author: when, how often, the country, part of the IP address, and the browser.
- Signed-in viewers are listed by account. The author's own views and failed or expired links are not logged.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/693

## Technical details

One statement after the answer, through `waitUntil`; no extra statement before the answer. Dedupe 30 minutes, 500 new rows per draft per UTC day. Implements #636 Task S3.
Screenshot: not needed, no screen changes; the page and answers are the same.
