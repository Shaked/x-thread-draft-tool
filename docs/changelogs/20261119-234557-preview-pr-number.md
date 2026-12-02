# Try-preview message shows the PR number

- The try-preview Telegram message now labels its link with the pull request number instead of only PR.
- If the number cannot be read from the link, the label stays PR.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/254

## Technical details

# Try-preview message shows the PR number (#250)

- The try-preview Telegram message labels its PR link "PR #<number>" (was "PR"); the link itself is unchanged.
