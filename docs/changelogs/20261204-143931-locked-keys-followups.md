# Your private drafts passphrase is not kept in the settings page once you turn the lock on

- After you turn on private drafts, the page keeps neither the suggested nor the typed passphrase.
- If another tab turned it on first and you press Start over, the unused suggestion is dropped and a new one is made.

Area: Security
Screenshot: not needed, no visible change
Link: https://github.com/Shaked/x-thread-draft-tool/issues/787

## Technical details

`startOver` in src/pages/PrivacySettingsPage.jsx makes a new suggestion. Three unit tests read the page's React hook state.
Wrap replacement was already refused without proof of the key (PR 721); API token reads of the wraps wait for an owner decision.
