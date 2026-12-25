# Who decides a rule: the app, an AI app or Jev

Shaked, 2026-12-25: Grok checked the iPhone 27.3.1 draft (version 40). Thirteen mechanical rules passed, seven of eight questions were settled, and Jev still marked "simple explanation of terms" as not passed. Grok guessed that Jev reads only text and misses the two embedded explainer posts, and asked Shaked to look. Shaked: the app "didn't react directly to whatever it needs to fix", Jev "is unaware of the entire context of the thread", and a check "cannot return false positives". He asked for the scenarios first, then decision trees on a Claude whiteboard he can comment on, linked from the docs, and no Mermaid.

## The decision trees

The whiteboard [Rule check decision trees](https://claude.ai/artifact/7dufmjdpoWS75irbSdpQ4B) holds the scenarios, the three trees (which rules a check uses, who answers a rule and when it is settled, what an AI app does next), what each judge can see, the alternatives and the open questions. It is private to Shaked's Claude account, and he comments on it there. Change the board when the behaviour changes.

## What was found

- Thread level and post level rules exist already (`scope`: thread, post, first, second or last post). The rule that Jev did not pass has the scope thread, and Jev got the whole thread.
- Jev gets the text of the posts, and for an image or a quoted post only that one is attached (`server/judge/jev.js`, `statePost`). Grok's guess was right. It got the rule's question and not its description (Task 2 changed that); in Shaked's rule only the description says that an embedded explainer counts.
- Jev answers with a probability, so its fail has no post, no quote and no reason. `check_writing_rules` listed it under `failed` and said `next: fix`, with nothing to fix from. A rule that one judge did not pass was never counted as passed, whatever another answered, so the AI app's own pass could not close it either.

## Tasks

- [x] Task 1. An answer with reasons decides. A current answer of an AI app or a person decides a question over Jev's, either way (`deciding` in `src/utils/writingRules/check.js`, used by the panel and by `check_writing_rules`). A fail of Jev that nobody has answered is an open question for the AI app: it comes in `questions` with `jev: "fail"` and `fail_posts`, `next` is `answer`, and the text says to pass it only when the app can point to the words that meet the rule. When the app's answers passed a rule that Jev did not, the result has `passed_over_jev` and the text says to name that in the report.
- [x] Task 2. Jev gets the description of a rule with its question (`passes` in `server/judge/jev.js`): in Shaked's rule about explaining terms only the description says that an embedded explainer counts. Shaked, 2026-12-25, on this and Task 3: "I trust fable on both". Measured with "Judge examples" on main, 24 default examples in English and Hebrew. Before (run 51769632419): 22 right, 0 wrong, 2 with no clear answer. After (run 51771692363): the same, so the change stays.
- [x] Task 3. A rule about an image or a quoted post that no judge could see is reported, not passed. Shaked left the choice to Claude (project chat, 2026-12-25: "I trust fable on both", about this and Task 2). A judge sends `unseen: true` with `not_applicable`; Jev's answer is marked the same when it skipped a post with an image or a quoted post, and the AI app is then asked. A rule that the app could not see either is in `not_seen`, the AI app tells the user to look, and the panel shows "Could not see it". An answer from a judge that could see settles it. Not chosen: asking the AI app to describe the image for Jev (an invented description would pass rules), and failing the rule (a rewrite cannot fix what nobody saw).
- [x] Task 4. An AI app gets what it has to open. Shaked, 2026-12-25, after Grok reported the image rule as `not_seen` for posts 4 and 5: "I think that fable has more work to do". The draft's own images were private addresses that open for nobody. A check with questions now has `attached`: per post its images, a private one as a signed link of the app that lives 10 minutes (the kind the share page and the thread view already use, #387), and its quoted post. No image is made public and nothing is stored.
- [ ] Task 5. Jev gets the text of a quoted post. Not started.
- [x] Task 6. An inexact quote does not lose an answer. Seen in Grok's log, 2026-12-25: evidence shortened with "..." refused the whole call ("evidence must be the exact words of the post") and Grok had to send every answer again. Shaked, 2026-12-25: "Let's improve based on what we know so far". The check keeps the longest piece of the evidence that is in the post, or none (`quotedIn` in `server/routes/rule-check.js`), so an invented quote is still never stored; the tool's schema says to copy the words.

## Decisions (Claude's, not Shaked's)

- The answer with reasons decides in both directions. The other ways are on the board: never ask Jev about posts with attachments (Jev would still fail text rules without a reason), or read quoted posts from X for Jev (needs X read access, not checked, and still no reasons).
- The stored answers do not change. The REST check marks an answer of Jev that does not decide with `overruled: true`, and `unanswered` is as before; the panel and the AI app tools read the answers through `deciding`.
