# Copy buttons for a post, its images and its link

- Copy post copies the text, the link and the images together, ready to paste.
- Copy image sits beside Remove image and puts the picture on the clipboard.
- Copy link sits beside Remove embed and copies the tweet link.
- Each button says "Copied", and shows a message if the copy fails.

Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/665

## Technical details

New `src/utils/clipboard.js` and `src/components/CopyButton.jsx`. Task #662.

Screenshot: img/20261202-062150-copy-post-image-link.png
