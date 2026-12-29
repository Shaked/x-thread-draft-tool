# Send the marks you reviewed

- Go can send your selection even when a network service changes the response header.

Use: In Mark mode, select the marks you want your bot to handle and press Go.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1175

## Technical details

GET marks includes the original marks_etag in the response body. The editor uses it for polling and sending, with the HTTP ETag as a fallback for older servers. Polling with a matching If-None-Match still returns 304 with no body. The server checks the exact marks revision, draft version and saved bot revision before sending.

Screenshot: not needed, the editor controls and their appearance are the same.
