# Share preview is isolated from the app

- The preview page now shows the share page inside a sandboxed frame.
- Share pages now send a security rule that turns off scripts and other loads and allows only https or inline images.
- Embedded X posts now show as a plain link.
- Image, embed and avatar links are kept only if they use https.
- The back link that ran a script was removed.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/300

## Technical details

# Share preview isolation

- Preview shows share HTML in a sandboxed iframe; renderer keeps only https image, embed and avatar URLs.
- Share HTML responses send a sandbox CSP; the javascript: back link is gone (Implements #273 Task R2).
