# Tests no longer write into the real repository

- Nothing changes in the app: the test suite now ignores git settings that a commit hook passes, so its temporary repositories stay separate.

Area: Docs
Link: https://github.com/Shaked/x-thread-draft-tool/pull/834

## Technical details

Issue #831. `tests/helpers/git-env.js` (`withoutGitEnv`) drops every `GIT_*` variable; `tests/unit/setup.js` removes them from the unit test process, so a new test gets the isolation by default. The three test files that run git pass that environment to each call. `tests/unit/plugin-pr-workflow.test.js` has a decoy test: it points `GIT_DIR` and `GIT_INDEX_FILE` at another repository and checks the decoy is unchanged.
