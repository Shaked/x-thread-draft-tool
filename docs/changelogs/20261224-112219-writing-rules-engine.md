# The checker behind writing rules is ready

- The part that checks a draft against your own rules now exists: banned words, patterns, length, bullets, links and more, in English and Hebrew. No screen or AI app uses it yet.

Area: Drafts
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1056
Screenshot: not needed, nothing on screen changed

## Technical details

Implements #1053 Task 2: `src/utils/writingRules/engine.js` (rules on a draft, and scoring a rule on its examples) and `pattern.js` (user patterns through `re2js`, with a limit on the size of the compiled pattern).
