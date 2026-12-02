# Thread Composition

- Compose multi-post threads.
- Character counting for 280-char constraints. The count reads "120/280" and turns red with "(n over)" past the limit. With the Components flag on (admin only: Admin > Feature flags), the digits roll when they change (Rare UI's animated counter, `src/ui/Count.jsx`); the text for a screen reader is the same and it is not a live region, so it does not announce each keystroke.
- Thread numbering workflows.
- Emoji picker support.
- Embedded tweet support. When an embedded link is not a tweet or the widget fails, the error shows "View tweet on X/Twitter" as an underlined link at least 44 px tall (in the light look the accent equals the body text, so the underline marks it as a link).
- Copy buttons (#662): Copy post copies the post's text and link as plain text, and text, link and images as HTML for rich editors (Docs, Notion, mail). Copy link beside Remove embed copies the embedded tweet URL. Each button says "Copied" for two seconds; a failure shows a toast.
