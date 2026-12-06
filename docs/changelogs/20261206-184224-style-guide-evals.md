# One style guide for every screen

- Agents now follow one style guide for the logo, the header, the amount of text, spacing, the GitHub and X marks, and phone fit, so new screens stop being built by guess.
- A set of 17 test tasks checks that an agent who reads the guide gets these answers right. It runs when the guide changes, on the Claude subscription.
- Nothing in the app looks different yet: the places where today's screens break the guide are listed in it, to be fixed one by one.

Area: Design
Link: https://github.com/Shaked/x-thread-draft-tool/pull/PRNUMBER

## Technical details

Screenshot: not needed, this change is docs and evals only and no page changes.

- `.claude/skills/ui-design.md` is the single entry point (new sections: Logo, Header bar, Copy, Spacing, Marks of other services, Phone fit, follow-ups); `docs/architecture/ui-components.md` stays the reference and links to it; `AGENTS.md` and `CLAUDE.md` point every UI task at it.
- `tests/eval/style/`: a promptfoo suite (`promptfooconfig.yaml`, 17 cases), a provider that calls `claude -p` with no tools and no API key (`claude-code-provider.mjs`), deterministic graders (`asserts.mjs`) and `run.mjs`. Run it with `npm run eval:style`; `STYLE_GUIDE=<file>` runs it against another guide. No CI job calls a model.
- `promptfoo` 0.126.0 is a pinned devDependency. Two scoped `overrides` (`cross-spawn` 7.1.2 under `@opencode-ai/sdk`, `ws` 8.23.1 under `engine.io-client`) keep `npm audit` at the level of main.
- `tests/unit/style-eval.test.js` checks the case list and the graders offline.
