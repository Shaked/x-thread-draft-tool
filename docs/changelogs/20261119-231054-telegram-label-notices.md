# Telegram notices for two labels

- Adding the try-preview label to a pull request, or the owner label to an issue or pull request, now sends a Telegram message.
- It sends only when the repository owner adds the label.
- Other labels and other senders send nothing.
- The workflow checks out the default branch and runs its script from there, never code from a pull request branch.
- Without the two secrets it skips and stays green.

Area: Admin
Link: https://github.com/Shaked/x-thread-draft-tool/pull/249

## Technical details

# Telegram notices for the labels `try-preview` and `owner` (#243)

- A `try-preview` label on a PR or an `owner` label on an issue or PR sends a Telegram message, only when the repository owner adds the label; other labels and other senders send nothing.
- The workflow `notify-labels.yml` runs from the default branch and never runs code from a PR branch; without the two secrets it skips and stays green.
