---
# gstack: design-md-format=spec
name: X Thread Draft Tool
description: A quiet writing surface with violet actions, steady lines of text and colored marks that carry the writer’s instructions.
colors:
  primary: "#6d28d9"
  on-primary: "#ffffff"
  primary-hover: "#5b21b6"
  primary-pressed: "#4c1d95"
  paper: "#ffffff"
  surface: "#f8f6fd"
  surface-secondary: "#efeafb"
  text: "#1d1730"
  text-muted: "#5c5273"
  border: "#8b80a6"
  rule: "#e4ddf3"
  accent: "#6d28d9"
  focus: "#7c3aed"
  success: "#067647"
  warning: "#955207"
  error: "#b42318"
  marker-hebrew: "#eab308"
  marker-voice: "#3478ef"
  marker-shorter: "#16a34a"
  marker-clearer: "#f97316"
  marker-note: "#db2777"
  marker-turquoise: "#0891b2"
  marker-purple: "#904eea"
  marker-coral: "#f05254"
typography:
  display:
    fontFamily: "Avenir Next"
    fontWeight: 700
    fontSize: "clamp(1.5rem, 1.25rem + 1vw, 1.75rem)"
    letterSpacing: "-0.02em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Noto Sans, Noto Sans Hebrew, Arial, sans-serif"
    fontSize: 1rem
    lineHeight: 1.5
  editor:
    fontFamily: "{typography.body.fontFamily}"
    fontSize: 1.125rem
    lineHeight: 1.6
  label:
    fontFamily: "{typography.body.fontFamily}"
    fontSize: 0.875rem
    fontWeight: 600
    letterSpacing: 0em
  mono:
    fontFamily: "Menlo, Consolas, monospace"
    fontFeature: tnum
rounded:
  sm: 6px
  md: 10px
  lg: 14px
  xl: 20px
  full: 999px
spacing:
  xs: 4px
  sm: 8px
  compact: 12px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-primary-pressed:
    backgroundColor: "{colors.primary-pressed}"
  input:
    borderColor: "{colors.border}"
    rounded: "{rounded.md}"
  post:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.lg}"
  nav-link:
    textColor: "{colors.text-muted}"
  nav-link-selected:
    textColor: "{colors.primary}"
---

# X Thread Draft Tool

## Overview

**Keep the draft in place.** A writer on a phone should be able to read a paragraph, mark three words and keep reading from the same line. A person reviewing hundreds of drafts or users should be able to open an item and come back to the same row.

**Thread Studio · [#1149](https://github.com/Shaked/x-thread-draft-tool/issues/1149).** The [mockups](docs/plans/thread-studio/preview.html) use sample data. The [implementation plan](docs/plans/1149-thread-studio.md) links to the changes and [editor evidence](docs/screenshots/ui-1149-post/README.md). Use the [UI guide](.claude/skills/ui-design.md), [shared components](docs/architecture/ui-components.md) and [tokens](src/styles/tokens.css) when building a screen. The preview’s screen, device and theme selectors stay in the prototype.

### First impressions

- The words get the most space. The title and first post start in one column.
- Violet identifies the action I can take. A colored underline tells me what I already asked for.
- When I tap **Rephrase like me**, I can immediately brush a phrase. The keyboard stays closed.
- I can tell which image, post or words a request belongs to. I can undo it there.

### Mode per surface

| Purpose | Surfaces | First decision |
| --- | --- | --- |
| Persuade | Sign-in | Can I draft privately here, and which provider should I use? |
| Operate | Your threads, draft, post, marking, markers, settings, upload | Where was I, and what can I do here? |
| Read, then operate | Jev, admin statistics, users and flags | What does the evidence show, and what can I change? |
| Read | Shared or published thread, About | What did the writer publish or share? Which version am I using? |

The design follows the writer’s phone and laptop walkthroughs, the original editor screenshot in #1149 and the [existing system](docs/plans/ui-design-system.md). It keeps the product’s purple palette and its needle logo. The proposed changes concern where controls sit, when they appear and what stays fixed.

## Colors

Use a restrained palette. Put text on paper, group related controls on a tinted surface and reserve the strongest fill for the main action. In dark mode, lighten each successive surface. Keep uploaded media in its original colors. Support Light, Dark and Match device.

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| Paper | `#ffffff` | `#100c1c` | Reading and writing |
| Surface / secondary | `#f8f6fd` / `#efeafb` | `#18132a` / `#231c3a` | Shell, groups and selected rows |
| Raised | `#ffffff` | `#1f1934` | Menus and floating controls |
| Text / secondary | `#1d1730` / `#5c5273` | `#eeeaf7` / `#aca3c4` | Content and metadata |
| Action / on action | `#6d28d9` / `#ffffff` | `#b69cff` / `#1b0f3d` | Primary button |
| Hover / pressed | `#5b21b6` / `#4c1d95` | `#cbb8ff` / `#ddd0ff` | Primary feedback |
| Border / divider | `#8b80a6` / `#e4ddf3` | `#776c99` / `#2e2648` | Input boundary / decorative rule |
| Focus | `#7c3aed` | `#c4b0ff` | 2 px ring with 2 px offset |
| Success / warning / error | `#067647` / `#955207` / `#b42318` | `#5ad69a` / `#f5b94a` / `#ff8577` | Pair the state with a word or symbol |

Text on paper measures 17.2∶1 in light and 16.3∶1 in dark. Secondary text measures 7.2∶1 and 8.1∶1. Primary button labels measure 7.1∶1 and 7.8∶1. Target at least 4.5∶1 for text and 3∶1 for essential non-text cues on their actual background. Decorative rules carry no meaning by themselves.

### Marker colors

The picker stores a seed. The draft shows ink over a tint with a visible line. The first five positions belong to the account’s defaults. The remaining colors are suggestions for new markers. The last two pairs are additions to the current palette.

| Position or color | Seed | Light fill / line | Dark fill / line | Line |
| --- | --- | --- | --- | --- |
| 1 · Fix the Hebrew | `#eab308` | `#fef08a` / `#a16207` | `#4a3c00` / `#facc15` | Solid |
| 2 · Rephrase like me | `#3478ef` | `#bfdbfe` / `#1d4ed8` | `#13315c` / `#7cb3ff` | Wavy |
| 3 · Make it shorter | `#16a34a` | `#bbf7d0` / `#15803d` | `#0d3b24` / `#4ade80` | Dashed |
| 4 · Make it clearer | `#f97316` | `#fed7aa` / `#c2410c` | `#4a2508` / `#fb923c` | Dotted |
| 5 · My note | `#db2777` | `#fbcfe8` / `#be185d` | `#4a1035` / `#f472b6` | Double |
| Turquoise | `#0891b2` | `#a5f3fc` / `#0e7490` | `#0b3a44` / `#22d3ee` | Solid |
| Purple | `#904eea` | `#e4d6ff` / `#7035b6` | `#3c2663` / `#c6adff` | Dashed |
| Coral | `#f05254` | `#ffd4d3` / `#be3643` | `#501e2d` / `#ff9289` | Wavy |

1. **Start with a free color.** Normalize to six hex digits. Reserve active defaults, overrides and custom colors. Offer the first free seed in table order. **Next unused** skips colors already offered during this edit. Editing starts with the saved value.
2. **When all eight are taken**, sample the hue circle locally at one-degree intervals, 68% saturation and 50% lightness. Exclude exact matches. Pick the candidate whose closest used color is farthest away using weighted squared sRGB distance `2ΔR² + 4ΔG² + 3ΔB²`. Break ties by hue. This is a repeatable suggestion, with no Jev call or guarantee of perceptual separation.
3. **Give the writer the last word.** Provide a native picker, hue slider, editable hex, live word sample and explicit **Used by …** or **Unused colour**. Deliberate reuse is allowed. Invalid input stays editable. Changing color preserves the name, target, instruction and draft selection.
4. **Keep text legible.** For arbitrary colors start at 28% seed mixed with paper for the fill and 44% seed mixed with text for the line. Move the line toward ink or the tint toward paper until both pass contrast in both themes. Keep the label, pattern, accessible name and selected check. A screenshot in grayscale should still identify the active instruction.

## Typography

Use **Avenir Next** at 600–700 for short headings where installed. Its broad, rounded letters distinguish the heading from tightly set metadata. Fall back to the app’s native sans stack. Keep writing, buttons, lists and Hebrew text in the familiar system faces so a font download never moves a line during a gesture. Use tabular figures for counts, Menlo or equivalent for hex and identifiers. No font assets or remote font requests.

| Role | Size and leading | Boundary |
| --- | --- | --- |
| Page | 24 px on phone, 28 px from 768 px, 1.25 | One short title |
| Section / row | 20 / 18 px, 1.25 | Sections and scannable titles |
| Post | 18 px, 1.6 | At most 70ch. Allow up to 2 line height for touch marking. |
| Body and editable fields | 16 px, 1.5 | Keep input text at least 16 px on phones |
| Metadata | 14 px, 1.5 | Dates, counts and help |

Let each title, paragraph, input and example determine its direction with `dir="auto"`. Isolate embedded names, counts, URLs and English terms with `bdi`. Check mixed Hebrew and English including final punctuation. Preserve line breaks, cursor direction and selection.

## Layout

Design from one column outward. Use the 4 px grid, 8 px within groups, 12–16 px between controls, 24–32 px between sections and 48 px for major breaks. Start with 16 px gutters. Spend extra width on context only when it fits.

- **Phone** — one reading column. Reserve the bottom toolbar, safe-area inset and an unobscured last line. The selected tool, undo and count stay in reach. An explicit edit can replace the tools with a bounded form. Restore the reading anchor on close.
- **Tablet and laptop** — from 768 px, try a 260–320 px side panel. Collapse it if it squeezes the writing column. Keep the same column width when review, editing or suggestions replace those tools.
- **Widths** — use 640 px for reading or settings, 880 px for the draft or library, up to 1200 px for admin tables. The title and post edges align. No persistent empty upload panel.
- **Place** — remember the draft, post, first visible text range and offset, selection and focus. Restore them after changes in mode or layout. On a list remember the tab, filter, row and scroll position. Retain the destination even if media resolves late.

## Elevation & Depth

Use a hairline between rows and a tint under the rail. Keep posts flat. Use the existing small shadow on a raised selection, medium on an overlapping toolbar and large only on a blocking surface. An opaque background keeps scrolling words from showing through controls. Reserve confirmation for consequential actions such as deletion or publishing.

## Shapes

Use 6 px for code and swatches, 10 px for controls, 14 px for groups, 20 px for sheets and full rounding for a small badge. Subtract the inset when nesting rounded shapes. Use the existing needle mark at 24 px in the home header and 48 px at sign-in. Back replaces the logo inside the app. Respect the configured header side and the provider marks.

## Components

### Across the site

| Surface | Phone | Laptop | Keep intact |
| --- | --- | --- | --- |
| Sign-in | Short promise and enabled providers | Same centered group | Nothing posts to X. Respect provider availability. |
| Your threads | Drafts and Published, one row per thread, New draft | Optional continuation or row details beside the list | Open directly. Keep duplicate and delete secondary. Never reveal locked content. |
| Draft | Title, save status, posts, Add post and Mark thread | Post outline and review beside the text | Group History, Check rules, Share, Viewers, Export, Lock and Publish by draft. |
| Post | Focus one post with previous, next and return | Show its place in the thread alongside | A view inside the same draft. One edit buffer and one save status. |
| Shared thread | One readable column | Same measure, centered | Read-only. No private marks, editor navigation or draft actions. |
| Upload | Post number, remaining slots, progress and outcome | Bounded drop area and previews | A one-time link can expire. Retain completed thumbnails on failure. |
| Settings, privacy, About | Short sections with current values | Narrow forms or key/value rows | Preserve existing entry points, feature flags and recovery steps. |
| Admin | Section selector, key values, labeled rows | Section navigation, aligned counts and tables | Preserve permissions, filters and return path. Keep risky actions separate. |

**Publish** moves a draft to Published and removes its uploaded images. Explain both consequences before confirmation and say that nothing is sent to X. Keep a locked draft opaque in lists, scans, previews and history until authorized. An expired share or upload explains the next step without exposing content.

### Marking and review

- **Words.** Tap a word or brush horizontally within one post. Vertical movement scrolls. Cancelled and ambiguous gestures leave no mark. Coalesce contiguous strokes with the same instruction without losing notes. Applying, clearing and undoing change paint and counts in reserved space. Never insert a note row into the reading flow.
- **Notes.** Only explicit note entry opens the keyboard. **Rephrase like me** carries its own instruction. Keep a free-note action available even after overriding **My note**. Offer to reuse the note with its target and text already filled in.
- **Media.** Keep existing image or embed actions with that item. **Image**, **Embed**, **My posts** and **Diagram** are independent choices. Check each selection. **My posts** plus **Embed** means “Find and embed one of my posts.” A writer can select both with no typing.
- **Review.** The mark count opens a list with target, excerpt, instruction and optional details. Allow two image requests with independent descriptions. For diagrams, infer steps, language and direction unless supplied. A removal mark leaves the asset in place. Flag missing targets and allow a correction.
- **Markers.** Show all five account slots first and allow inline edit and restore. Keep the position when the meaning changes. Show name, instruction, color and target for custom markers. Use one creation form for the toolbar, marker list, note reuse and Jev. Preserve previous marks’ original meaning and appearance. At the existing 20-custom-marker limit, retain input and explain how to make room.

### Jev

Lead with **New markers**. Show a proposed instruction, target, number of distinct supporting notes and expandable original examples. A short bar shows frequency. **Add** uses a free color. **Edit** opens the same picker. Keep **Marker usage** separate and count saved applications even without notes.

Derive candidates from the writer’s free text. Use Jev’s yes/no checks to test support, including overlapping themes. “Use my voice and keep the opening” can contribute **Keep my opening** even when voice is already covered. Exclude equivalent active instructions for that target. Leave vague notes unclassified. A scan requires an explicit action and disclosure of what leaves the app. Exclude locked drafts and other accounts. Distinguish empty input, no new themes, partial results, failure and completion.

### Interaction states

| State | Feedback |
| --- | --- |
| Rest, hover, press | One prominent action per group. Tint the row on hover. Deepen the pressed fill without changing dimensions. |
| Keyboard and touch | Visible focus, meaningful names and 44 × 44 px control targets. Offer keyboard alternatives to brushing. Keep focus visible above the keyboard. |
| Selected | Use a check, underline or word plus color. Announce the updated count politely. |
| Disabled or pending | Explain the reason. Reserve space for progress, prevent duplicate submission and keep navigation usable. |
| Empty or loading | Give the next useful action. Match placeholder heights to the loaded rows. |
| Failed save | Preserve text, draft position and selection. Offer Retry beside the status. Report Saved only after acknowledgment. |

## Do's and Don'ts

- Do keep the same visible word under the finger through marking and undo.
- Do put actions beside the item they affect and scope them to its stable identity.
- Do make new instructions easy to discover and known instructions easy to reuse.
- Don’t open a dialog to apply a mark, select a request or change a color.
- Don’t let badges, helper text or arriving media push a paragraph down.
- Don’t turn the number of times someone used a default into a new suggestion.
- Don’t expose preview-only screen controls or sample data in the app.

## Motion

Keep motion functional. Paint a mark immediately. The only flourish is a check appearing in its reserved corner. Use 120 ms for hover or press, 200 ms for a tool change and 280 ms for a drawer, using the product’s standard easing. Never animate line height, post position or scroll restoration. With reduced motion, apply the final state immediately.

## Decisions Log

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12-27 | Use gstack’s [design consultation](https://github.com/garrytan/gstack/blob/main/design-consultation/SKILL.md) and the iterated mockups for a site-wide proposal | Carry the accepted marking behavior across the existing UI. |
| 2026-12-27 | Reserve thumb space and a matching laptop rail | The phone loses a little reading height. Toggling an action leaves the next line still. |
| 2026-12-27 | Keep focused post editing inside a draft | Previous, next and return can share unsaved text and the reading position. |
| 2026-12-27 | Suggest colors locally, keep Jev for new instructions | A color is available immediately and needs no private text. |
| 2026-12-27 | Separate discovery and usage | A common default can be valuable without hiding the writer’s less obvious preferences. |
