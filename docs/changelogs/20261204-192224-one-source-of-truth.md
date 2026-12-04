# The dispatcher's rules are now in one file: docs/operations/dispatcher.md

- Start and slots, models, merge and close, and the Handoff moved there from AGENTS.md. Shaked's dated decisions stay in AGENTS.md, with a link.
- A session the dispatcher starts never merges; the dispatcher merges. AGENTS.md, the dispatcher file and the child prompt now say so, and a test fails when they disagree.
