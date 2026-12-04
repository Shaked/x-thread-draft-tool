# Drafts still save when the master key value is bad before the switch

- If the master key value is not a valid key and encryption has never turned on, drafts save as plain text, as with no key.
- Admin status shows "off (bad master value)" and names the setting, never its value.
- Once encryption is on, a bad key still makes saving answer 503 instead of saving plain text.

Area: Drafts
Screenshot: not needed, no screen changes
Link: https://github.com/Shaked/x-thread-draft-tool/issues/758
