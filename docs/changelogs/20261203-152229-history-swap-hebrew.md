# Restore message during a lock swap now has Hebrew

- When a History restore has to wait for a lock or unlock to finish, the message is now also in Hebrew.
- The language follows the page language, the same as the lock and unlock texts.
Area: Editor
Link: https://github.com/Shaked/x-thread-draft-tool/pull/747
Screenshot: not needed, the message only shows during a lock or unlock swap, which a screenshot cannot reach reliably

## Technical details

`src/utils/restoreText.js` holds the English and Hebrew texts and the page-language pick. `src/pages/DraftEditor.jsx` uses it in
`restoreRevision`. Tests: `tests/unit/restoreText.test.js`. The History panel stays English.
