# Put your own images and GIFs on a post, in Edit and in Mark mode

- Mark mode has "Add my image or GIF" on every post, next to asking AI for one.
- Small pictures show the order and how many of the 4 images are used. Replace or remove just one.
- A GIF you upload stays animated. It used to become a still picture.
- If one file fails, the others stay and you can try that one again. You are asked before an extra file is left out.

Use: Open a draft and tap the image button, or Add my image or GIF in Mark mode.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1193

## Technical details

Implements #1169 Task 1 and the upload half of Task 2. `ImageUpload.jsx`, `useImageFiles.js` and `src/utils/imageFiles.js` serve both modes; `ImageThumbs.jsx` replaces the dots of the carousel. `compressImage` returns a GIF unchanged. The client now checks 4 MB after the resize, which is the server's limit, instead of 5 MB before it, so a large phone photo works; the upload link page does the same. A Go waits for a running upload. No API change.

Screens: /draft/sample
