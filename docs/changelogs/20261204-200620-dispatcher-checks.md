# Owner question checks switch on by themselves, and bot-tag comments need fewer exact prefixes

- Each dispatcher tick creates the owner marker file when it is missing, so the question checks run without a hand step. A malformed question entry is let through instead of blocked.
- Grokbot comments also keep their limits behind a halfwidth filler, a braille blank, `~`, `#`, a `- ` bullet or an HTML tag, and ignore invisible characters inside the brackets (#807).
