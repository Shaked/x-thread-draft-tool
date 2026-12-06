---
name: ui-design
description: How to add or change a page, component, colour, spacing, text size, icon or interaction with the design system (tokens, src/ui components, checklist before the PR). Read it before any UI change; read ui-debug for running the app, screenshots and error capture.
---

# Skill: UI design with the design system
Use this skill for any change to a page, component, colour, spacing, text size, icon or interaction in src/,
and for new pages (admin, view-as bar).

## The system in one screen
- Tokens: src/styles/tokens.css is the only place for colour, size, font, time, shadow and z-index values.
- Components: src/ui/, listed with props in docs/architecture/ui-components.md. Pages only compose them.
- Plan and decisions: docs/plans/ui-design-system.md (sections 2 to 4).

## Debugging and screenshots
- Run the app, sign in, take screenshots and capture errors with `.claude/skills/ui-debug/SKILL.md`. This skill does not repeat it.

## Add or change a page
1. Start from Page + PageHeader + Section. Pick the page width (narrow, default, wide).
2. Use only src/ui components and their props. No CSS file in src/pages. No style= prop.
3. Need something the kit does not have? First check the component list. Then add a prop to an existing component,
   or a new component in src/ui with a row in the list (props, states, example) in the same PR.
4. One primary button per screen. Destructive actions use variant danger or danger-quiet and useConfirm.
5. User text gets dir="auto".

## Add or change a component
1. One file src/ui/<Name>.jsx (+ <Name>.css). Class names ui-<name>, ui-<name>--<variant>.
2. Values only from tokens. Logical CSS properties only.
3. Write every state: default, hover (inside @media (hover: hover)), pressed, focus-visible, disabled
   (disabledReason), loading (same width).
4. Touch target 44 px. Transitions name their properties and use the duration tokens.
5. Update docs/architecture/ui-components.md.

## Buttons: icon, icon + text, or text
Pick the form by the control's job, not by the space left over.
1. Icon only (IconButton): a tool the user presses often and that repeats on the screen or sits in a toolbar, a row, a card header or over media, AND whose icon is one of the known ones: copy, duplicate, trash, close, menu, history, share, export, emoji, image, link, drag, prev, next, more, plus, sync. Examples: History, Copy, Duplicate draft, Remove post, Remove image, carousel arrows. Per-row actions in a list (Duplicate draft, Delete draft, Revoke token) are icon only with a label. `duplicate` means make a copy of a draft; `copy` means copy text (#849).
2. Icon + text (Button with icon): page-level actions in the header on screens from 768 px, and the one primary action. Under 768 px they sit in the bottom bar and show the icon only (AppBar.css does this; do not redo it).
3. Text only (Button): an action that happens once on the screen and has no known icon, every button in a dialog, banner or empty state (Restore this version, Keep mine, Close), and any destructive action that cannot be undone (Delete user). A retry or reload button in a banner (Try again, Reload) is text plus the `sync` icon (#849).
4. Never put a text button on top of a picture. Over media use IconButton only.
5. A new action in the editor header goes in PageHeader `actions`, never in `status`. `status` holds text and badges only.

### Size and spacing
- IconButton is 44 x 44 with a 20 px icon. Do not make a smaller one. No size prop.
- Text buttons in a row or card header use size="sm" (36 px with a mouse, 44 px on touch). Page actions use md.
- Gap between buttons in one group: --space-2. Between two groups: --space-4 or a divider. Destructive buttons sit last (inline end) in their group.

### Grouping
- Three or more actions of one kind on the same object (copy text / link / image; share links) become ONE Menu with a trigger named by the verb (Copy, Share, Export). Two actions may stay as two buttons.
- At most 2 controls in a post header besides the drag handle and the number. More go into a menu.
- Menu items are text, start with the verb, and say the object: "Copy text", "Copy link", "Copy image 2".

### Name and tooltip
- Every icon-only control has `label`. It is the accessible name and the tooltip. Verb first, then the object, 2 to 4 words, no full stop: "History", "Copy post 2", "Remove image".
- When the same control repeats, the label carries the number: "Remove post 3".
- A Button with visible text: do not set ariaLabel unless it adds the number ("Remove" -> "Remove post 3"), and then it must start with the visible text. `title` is only for an extra explanation, never a second name.
- Interface text is English. Do not add a Hebrew string to the web app until it has a translation table; then every label goes through it. MCP views already have both languages: a control added there needs both.
- A control that opens a dialog or menu sets haspopup ("dialog" or "menu") and, for a menu, expanded.

### Right to left
- Logical CSS properties only. Icons that point (prev, next, back, chevron, undo-style arrows) get `mirror`. Icons that do not point (copy, trash, history clock, link, image) are never mirrored.
- Never type an arrow or a tick as text ("←", "✓"). Use Icon.

### States
- Copied: the icon changes to `check` for 2 seconds, the label becomes "Copied", and a polite live region says "Copied". The button keeps its size. A failed copy shows a danger toast (never silent).
- Loading: the spinner replaces the icon, same size, aria-busy, clicks ignored.
- Disabled: prefer disabledReason (the button stays focusable and the reason shows as tooltip and help text). Hide a control only when it can never apply on this screen (read-only view); otherwise disable it.
- Destructive icon-only buttons are allowed only when the action can be undone (History restores it) or asks with useConfirm. They use the danger tone.

### Phone width and short space
- Never wrap a button label onto two lines and never let a row scroll sideways at 320 px.
- When a row does not fit, drop things in this order: 1) text of secondary buttons (icon stays), 2) secondary actions move into one "More" menu (icon `more`), 3) the primary action keeps its text down to 360 px. Destructive and primary actions never go behind "More" alone; navigation (Back, Menu) never moves.
- Bottom bar: at most 5 icons plus the primary action. A sixth action means two of them become one Menu.

### Adding an icon
- One path in PATHS in src/ui/Icon.jsx: 24 x 24 viewBox, line only (stroke, no fill), same stroke as the rest, name is one lowercase word. Add the name to the Icon row in docs/architecture/ui-components.md in the same PR.
- Reuse before adding: one icon means one thing everywhere (link = embed link, share = share link).

## Checklist before the PR (copy into the PR body)
- [ ] npm run test:unit passes (token lint, contrast, component list).
- [ ] npx playwright test -g "UI audit" passes (it runs both audit-early.spec.ts and ui-audit.spec.ts); the page is in MIGRATED in tests/e2e/ui-audit-cases.ts.
- [ ] New scenes added to tests/e2e/screens.spec.ts; before (from a main worktree) and after shots at 390 light and
      1280 dark in docs/screenshots/ui-<task>/; the rest in the ui-audit CI artifact.
- [ ] No text or behaviour change beyond what the task says.
- [ ] Hebrew text checked (one RTL screenshot for a page that shows user text).

## How to run the checks
- npm run test:unit
- npm run build && npx vite preview --host 127.0.0.1 --port 4173 & npm run dev:api &
  then XT_BASE_URL=http://127.0.0.1:4173 npx playwright test -g "UI audit"
- npm run screens (all screenshots, see tests/e2e/screens.spec.ts)
- In a cloud session the pre-installed Chromium needs launchOptions.executablePath '/opt/pw-browsers/chromium'
  when the repo's Playwright version differs.

## Keeping this skill current
- The weekly review (#294: .claude/skills/product-care.md and docs/operations/weekly-review.md, both created by #294)
  reads this file. It checks: browser support of the CSS
  features used (light-dark(), :focus-visible, logical properties, dvh), the axe-core version and its WCAG tags,
  and the WCAG version.
- Each fact it checks gets a source URL and a "last checked" date. Facts it did not check say "not checked".
- Small text fixes: the weekly run edits and merges them after Opus validation. Any change to a rule, a token value
  or a component contract: a PR that waits for Shaked: say so in the Handoff; the dispatcher or Shaked adds the label `owner` (Shaked approves).
