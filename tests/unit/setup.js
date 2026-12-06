import '@testing-library/jest-dom/vitest'

// A commit hook exports GIT_DIR and GIT_INDEX_FILE: no unit test may inherit them, so a git call in a
// temporary directory (including one made by a script the test imports) cannot reach the caller's repository (#831).
for (const key of Object.keys(process.env)) {
  if (key.startsWith('GIT_')) delete process.env[key]
}
