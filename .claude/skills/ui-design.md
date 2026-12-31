---
name: ui-design
description: The style guide for every UI change. It decides where the logo goes, the header order, how much text a screen carries, which space token fits which gap, how other services' marks are used, phone fit, and the button, icon and component rules. Read it before any UI change; read ui-debug for running the app, screenshots and error capture.
---

# Skill: UI design with the design system
The one style guide for any change a person sees in `src/`. Do not guess: if this guide does not decide it, ask Opus, then add the rule here.
- Tokens: `src/styles/tokens.css` is the only place for colour, size, font, time, shadow and z-index values.
- Components: `src/ui/`, with props, states and examples in [`docs/architecture/ui-components.md`](../../docs/architecture/ui-components.md) (the reference; the rules are here). Pages only compose them.
- Run the app, sign in, take screenshots and capture errors with `.claude/skills/ui-debug/SKILL.md`. This guide does not repeat it.

## Logo
Always the `Logo` component, sizes `md` (24 px) and `lg` (48 px) only. Never an `<img>`, a third size, a new colour, a stretch or a `style`.
| Screen | Logo | Where |
|---|---|---|
| Signed-in page without a Back link (draft list) | `md` + the app name | First in the header bar, at the inline start, in line with the page title. Together they are one link to `/`. |
| The same page with the header layout `left` | `md` on its mount + the app name on two lines | After the menu button. One link to `/`. See "Header bar", layout `left`. |
| Signed-in page with a Back link (settings, admin, editor) | none | The Back link takes the logo's place. |
| Sign-in | `lg` + the app name | Centred, on one line with the `h1` (the app name) at every width, nothing above it (`Hero` does it). |
| Loading screen | `lg` + the app name | Start of the page, name beside it. |
| Other signed-out screen (shared preview, a draft that needs sign-in) | `md` + the app name | Top of the page, above the title, one link to `/`. |
- The logo is decorative (`aria-hidden`), so the text "X Thread Draft Tool" always sits beside it or directly under it.
- Once per screen. Never in a dialog, the menu drawer (its title is "Menu", no app name), a card, a banner, a toast, an empty state or a list row, and never as decoration.
- At least `--space-2` of clear space on every side. Nothing sits between the logo and the app name.
- The app name beside the header logo shows from 360 px; under 360 px only the logo shows and the name stays for screen readers.
- Header layout `left` only: the logo sits on a mount, `--space-1` of `--color-accent-soft` on every side, radius `--radius-md`, with no line around it (a dashed frame reads as a focus ring or a drop zone; Shaked, 2026-12-09). The name is two lines: "X Thread" (`--font-size-lg`, bold) over "Draft Tool" in capitals (`--font-size-xs`, semibold, `--color-text-soft`), with a running stitch under it: a dashed `--color-accent` line, `--border-width-strong`, as wide as the name (the logo is a needle and thread). The focus ring is the solid `--color-focus` outline around the whole link, and the stitch hides while it shows. The bar is 64 px high in both layouts. The mount is part of the logo here, so the clear space is counted from the mount and the gap to the name is `--space-3`. `PageHeader` draws it; nothing else may.

## Header bar (signed-in pages)
One bar, `PageHeader`. Order from the inline start: 1) the logo and app name, or the Back link, 2) the page actions, then Sign out (from 768 px; under 768 px they are in the bottom bar, which `AppBar` does itself), 3) the Menu button, last, at the inline end. The drawer opens from the same edge, titled "Menu".
- The menu glyph's end edge lines up with the content's end edge, and the logo's start edge with the title's. The Admin badge is in the drawer, next to the Admin link, never in the bar.
- The page title (`h1`) is under the bar, never in it, except the editor's mark mode with the flag `slim_header` on (`PageHeader` `compact`): there the title and the save badge are in the bar. Title 1 to 4 words, sentence case: "Your threads", "API tokens".
- A new page action goes in PageHeader `actions`, never in `status` (text and badges only) and never next to the logo.
- The bar has two layouts, the `PageHeader` prop `layout`. `right` is the default and is the order above. `left` (#961): 1) the Menu button, first, at the inline start on every page, its glyph's start edge on the content's start edge, 2) the logo on its mount and the two-line app name, or the Back link, 3) the page actions, then Sign out (from 768 px). The drawer opens from the inline start edge, titled "Menu", with no app name and no logo; the Admin badge stays in the drawer.
- One layout per screen, chosen by the feature flag `header` (values `right` and `left`; audience none, admin or all; it starts at admin with `right`, so everyone has `right` until the admin changes it on `/admin/flags`, section "Top bar"). `PageHeader` reads what the account gets from `user.flags.header` of `/api/auth/me`. A page never passes `layout` itself.
- Signed-out screens use `bar={false}`: no menu, no actions, no bottom bar.
- A settings page: `<Page width="narrow">`, `<PageHeader title="…" back={{ to: '/', label: 'Back to drafts' }} />`, no logo.

## Copy: how much text a screen carries
A screen says one thing and has one primary action. Cut before you add.
| Part | Limit |
|---|---|
| Page title, empty-state title, section title | 1 to 5 words, sentence case, no full stop |
| Subtitle, empty-state description | One sentence, at most 12 words |
| Section description, banner, help text | One sentence, at most 20 words; link to the docs for the rest |
| Dialog body | At most 30 words |
| Button | Verb first, 1 to 3 words, sentence case: "New draft", "Create token". "Sign in with GitHub" is the one longer form |
| Signed-out pitch (sign-in) | One tagline of at most 8 words and up to 3 points of at most 40 characters each, before the first button: about 30 words, never above 35. Count them. Tagline today: "Draft X threads. Nothing is posted to X." (8 words) |
- Never say one thing twice on a screen: a description does not repeat its title or its button, and no box repeats what the buttons say.
- A `Banner` is for a state the person must know (error, warning, locked). Never for a pitch, a tip or "no sign-up required".
- Empty state: what is empty, at most one line that adds a fact, and one primary text button. No second button, no icon, no logo, no picture.
  Write the variant (a Button is secondary by default): `<EmptyState title="No drafts yet" action={<Button variant="primary" onClick={createNewDraft}>New draft</Button>} />`
- Words: draft, thread, post (never "tweet"); "Sign in" and "Sign out" (never "log in"); "X" (never "Twitter"). Never say the app posts to X.
- No "please", "simply", "just", "click here", "welcome", exclamation marks or emoji. User text gets `dir="auto"`.
- Interface text is English: no Hebrew string in the web app until it has a translation table. MCP views have both languages: a control added there needs both.

## Spacing: which token for which gap
Use `Stack` and `Inline` `gap` (steps 1, 2, 3, 4, 6, 8 only). No margin, spacer element or `style` on a page.
| Gap | Token | Step |
|---|---|---|
| A label and its help or error text; lines of one item | `--space-1` (4 px) | 1 |
| Parts of one group: icon and label, buttons of one group, title and subtitle, logo and name, points of a list | `--space-2` (8 px) | 2 |
| Rows of one block: form fields, lines of a card | `--space-3` (12 px) | 3 |
| Blocks in a section or a card; two groups of buttons; card padding; the phone gutter | `--space-4` (16 px) | 4 |
| The header and the content; the page top; parts of one section | `--space-6` (24 px) | 6 |
| Two `Section`s of a page: `<Stack gap={8}>` | `--space-8` (32 px) | 8 |
- `--space-12` (48 px) is only the room inside `EmptyState`. `--space-10` and `--space-16` are not for page layout.
- Never stack two paddings (a card in a card, a padded box in a card). A single action needs no card around it.
- On a phone no gap between two parts is above 24 px, except inside `EmptyState`.

## Marks of other services (GitHub, X)
- Only the service's official mark, through `Button` `brand="github"` or `brand="x"` (`BrandMark`). Never draw one, never use `Icon` for it (`Icon` `x` is not the X mark), never paste an `<svg>`.
- Only to point at the service: its sign-in button or its row in a list of connected accounts. Never as decoration and never next to our logo.
- Unaltered: 20 px, one flat colour, never mirrored, tilted, outlined or recoloured, and never larger than our logo. The colour is pure black or white, never the accent: `--color-brand-mark` on a secondary button, `--color-brand-mark-on-accent` on the primary one. `BrandMark` sets it; a page never does.
- Wording: "Sign in with GitHub", "Sign in with X". GitHub is the primary button; X is `variant="secondary"` right under it, gap `--space-2`.
- A new service: copy the path byte for byte from simple-icons, and write its version and licence in the reference doc.

## Phone fit (390 x 664)
- The first screen at 390 x 664 (iPhone Safari) shows the main action in full: the primary button's bottom edge is at most 664 px, or 608 px on a page with the bottom bar (56 px).
- A signed-out screen fits whole: `scrollHeight <= 664`. Check 375 x 548 too. No sideways scroll at 320 px.
- Prove it with Playwright: `setViewportSize({ width: 390, height: 664 })`, then `boundingBox()` of the primary action: `y + height <= 664` (or 608).
- When it does not fit, cut in this order: 1) a box that repeats the buttons, 2) the card around a pitch or around one action (remove the card, keep its content), 3) second sentences, 4) gaps down to `--space-2`.
  Never shrink text under 14 px (`--font-size-sm`) or a target under 44 px, and never hide the primary action.
- Never wrap a button label onto two lines. When a row does not fit, drop in this order: 1) the text of secondary buttons (the icon stays),
  2) secondary actions move into one "More" menu (icon `more`), 3) the primary action keeps its text down to 360 px.
  Destructive and primary actions never go behind "More" alone; navigation (Back, Menu) never moves.
- Bottom bar: at most 5 icons plus the primary action. A sixth action means two of them become one Menu.

## Keeping the writer’s place

Apply [DESIGN.md](../../DESIGN.md) with the shared [UI components](../../docs/architecture/ui-components.md). The selectors in the mockups are for comparing examples. Keep each route’s permissions, header side, feature flags and real save status.

- Use `Page` with the narrow measure for settings, About and shared reading. Align the draft title and the post column. Return to the same tab, row and filter in the library and in Admin. A locked row shows no excerpt.
- Focus shows the same post in the same editor. Preserve the text field, selection direction and save queue. Reserve space for late media. Check the keyboard, sticky header, safe area and phone bar together.
- While marking, keep the swatches together and the selected swatch in view. Route Undo and Review through the existing app bar. Reserve space for feedback. Check the same word before and after each action, including cancellation. At a fixed size it may move by at most one CSS pixel. Leave vertical movement to scrolling.
- Use `MarkerColor` for new markers, changes and suggestions. A seed supplies the sample, tint and underline. Keep the name, line pattern and selected state visible. Let a writer reuse a colour deliberately. Show usage separately from the suggestions a scan found.
- Compare 320, 390, 768 and 1280 px in both themes. Include mixed English and Hebrew, 200% text, a long thread and an empty draft. Use real touch events and repeat the same actions with the keyboard. Check success and a lost save response.

## Add or change a page or a component
1. A page starts from Page + PageHeader + Section. Widths: `form` (sign-in), `narrow` (settings, about), `default` (draft list, editor), `wide` (admin tables).
2. Only `src/ui` components and their props. No CSS file in `src/pages`. No `style=` prop. Something missing: add a prop or a component in `src/ui`
   with a row in the reference doc (props, states, example) in the same PR.
3. One primary button per screen. Destructive actions use variant danger or danger-quiet and useConfirm. `DeleteButton` does both: `<DeleteButton label="Delete draft" confirm={{ title, body, confirmLabel }} onConfirm={remove} />` (it has no `onClick`).
4. A component is one file `src/ui/<Name>.jsx` (+ `<Name>.css`), classes `ui-<name>`, `ui-<name>--<variant>`, values only from tokens, logical CSS properties only.
5. Write every state: default, hover (inside `@media (hover: hover)`), pressed, focus-visible, disabled (disabledReason), loading (same width).
   Touch target 44 px. Transitions name their properties and use the duration tokens.

## Buttons: icon, icon + text, or text
Pick the form by the control's job, not by the space left over.
1. Icon only (IconButton): a tool pressed often that repeats on the screen or sits in a toolbar, a row, a card header or over media, AND whose icon is a known one: copy, duplicate, trash, close, menu, history, share, export, emoji, image, link, drag, prev, next, more, plus, sync, replace (another file in the place of this one). Per-row actions in a list (Duplicate draft, Delete draft, Revoke token) are icon only with a label. `duplicate` copies a draft; `copy` copies text.
2. Icon + text (Button with icon): page-level actions in the header from 768 px, and the one primary action.
3. Text only (Button): an action that happens once on the screen and has no known icon, every button in a dialog, banner or empty state, and a destructive action that cannot be undone (Delete user). A retry or reload button in a banner is text plus the `sync` icon.
4. Never a text button on top of a picture: over media use IconButton only.
- Size: IconButton is 44 x 44 with a 20 px icon, no size prop. Text buttons in a row or card header use `size="sm"`; page actions use md. Destructive buttons sit last (inline end) in their group.
- Grouping: three or more actions of one kind on one object become ONE Menu named by the verb (Copy, Share, Export). At most 2 controls in a post header besides the drag handle and the number. Menu items are text, verb first, with the object: "Copy text", "Copy link".
- Name: every icon-only control has `label` (the accessible name and the tooltip): verb, then object, 2 to 4 words, no full stop; a repeated control carries the number: "Remove post 3". A Button with visible text sets `ariaLabel` only to add the number, starting with the visible text. `title` is never a second name.
- A control that opens a dialog or menu sets haspopup ("dialog" or "menu") and, for a menu, expanded.
- Right to left: icons that point (prev, next, back, chevron) get `mirror`; icons that do not point, the logo and brand marks are never mirrored. Never type an arrow or a tick as text ("←", "✓"): use Icon.
- Copied: the icon becomes `check` for 2 seconds, the label "Copied", a polite live region says "Copied"; a failed copy shows a danger toast.
- Loading: the spinner replaces the icon, same size, aria-busy. Disabled: prefer disabledReason; hide a control only when it can never apply on this screen.
- Destructive icon-only buttons only when the action can be undone (History) or asks with useConfirm; they use the danger tone.
- A new icon: one path in PATHS in `src/ui/Icon.jsx` (24 x 24, line only, one lowercase word) and its name in the Icon row of the reference doc. One icon means one thing everywhere.

## Where main breaks these rules (follow-ups, not part of a guide change)
- Copy: "Please try again" in `src/components/LoginPage.jsx` (the guide bans "please").

## Checks
- Changed this guide or `tests/eval/style/`: run `npm run eval:style` and paste the pass count in the PR (for example "16 of 16 passed"). It runs through Claude Code on the subscription: no API key, never in CI.
- [ ] `npm run test:unit` passes (token lint, contrast, component list).
- [ ] `npx playwright test -g "UI audit"` passes; the page is in MIGRATED in `tests/e2e/ui-audit-cases.ts` (how to run it: ui-debug, section 6).
- [ ] New scenes in `tests/e2e/screens.spec.ts`; before and after shots at 390 light and 1280 dark in `docs/screenshots/ui-<task>/`.
- [ ] Phone fit measured at 390 x 664; one RTL screenshot for a page that shows user text.
- [ ] No text or behaviour change beyond what the task says.
- The weekly review (`docs/operations/weekly-review.md`) re-checks the facts here (browser support, axe-core and WCAG versions). A change to a rule,
  a token value or a component contract is a PR that waits for Shaked: say so in the Handoff.
