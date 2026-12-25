# The jobs that need a key can read it again

- The jobs looked for the small 1Password vault under a name it does not have, so they stopped. They now use its real name.

Area: Security
Link: https://github.com/Shaked/x-thread-draft-tool/pull/1115

## Technical details

- `.github/op-secret.sh` reads the vault `Public facing Github Shaked Projects`; #1105 called it `public-repos`. It still stops when the token opens any other vault, or more than one.
