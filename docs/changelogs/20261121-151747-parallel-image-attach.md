# Up to four images added at once attach

- An AI chat can now add several images to one post in parallel calls, and all of them attach, up to 4 per post.
- Before, all but one failed with the draft changed since you read it.
- Each call re-reads and retries a limited number of times when the draft changed. A post still holds at most 4 images.
- If a call cannot attach its image, the uploaded file is deleted.

Area: AI apps
Link: https://github.com/Shaked/x-thread-draft-tool/pull/370

## Technical details

Adding several images to one post at once from an AI chat no longer fails: parallel `add_image_from_url` calls each retry on a stale write (they got "The draft changed since you read it" before), and a call that cannot attach its image deletes the uploaded file (#367).
