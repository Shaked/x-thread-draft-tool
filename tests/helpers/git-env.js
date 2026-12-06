// A commit hook exports GIT_DIR, GIT_INDEX_FILE and friends, which point git at the caller's repository.
// A test that runs git in a temporary directory must not inherit them (#831).

/** The environment without any GIT_* variable. Pass it as `env` to every git call a test makes. */
export function withoutGitEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('GIT_')))
}
