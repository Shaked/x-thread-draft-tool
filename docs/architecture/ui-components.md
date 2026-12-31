# UI components

The living list of the shared components in `src/ui/` (plan `docs/plans/ui-design-system.md`, section 3).
This file is the reference (props, states, examples). The rules (where the logo goes, the header order, copy limits, the spacing scale,
brand marks, phone fit, buttons) are in the style guide [`.claude/skills/ui-design.md`](../../.claude/skills/ui-design.md): read it first.
Pages only compose these and pass props. They take no `className`, and pages have no CSS of their own.
`tests/unit/ui-components.test.js` checks this file against `src/ui/`: every `## <Name>` below is a file in `src/ui/`, every
file has a section, a `Status:` line (`built`, or `not built:` with a reason), a props table and an example.

Some components have a second implementation behind the Components feature flag (`xt-kit`, `src/utils/skin.js`): real Rare UI components copied into `src/ui/rare/` (licence in `THIRD_PARTY_LICENSES/rare-ui.md`). They are styled only with Tailwind utilities that take token values (`src/styles/rare-kit.css`; the token lint checks their class strings) and load in their own chunk. The wrapper in `src/ui/` keeps our props, so pages do not change. Files in `src/ui/rare/` have no section of their own; their wrapper's section names them.

## Icon
- File: `src/ui/Icon.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `name` | `share` \| `agent` \| `x` \| `export` \| `publish` \| `signout` \| `menu` \| `close` \| `chevron` \| `drag` \| `image` \| `link` \| `emoji` \| `plus` \| `prev` \| `next` \| `compose` \| `lock` \| `history` \| `copy` \| `eye` \| `check` \| `trash` \| `more` \| `back` \| `sync` \| `duplicate` \| `marker` \| `rules` \| `undo` \| `search` \| `diagram` \| `gif` | required | Line icon from one set. |
| `size` | `md` \| `lg` | `md` | 20 px or 24 px (`--icon-size`, `--icon-size-lg`). |
| `mirror` | boolean | `false` | Flips the icon in right-to-left text (arrows, chevrons). |

- States: none. Drawn in the current text colour; decorative (`aria-hidden`).
- `marker` (a highlighter) means mark words; `rules` (a checklist) means check the writing rules.
- `duplicate` (two pages with a plus) means make a copy of a draft; `copy` means copy text. Never use one for the other.
- Example: `<Icon name="menu" />`

## Page
- File: `src/ui/Page.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `width` | `form` \| `narrow` \| `default` \| `wide` | `default` | 480 (`--dialog-w`, the sign-in column), 640, 880 or 1200 px (`--page-w-narrow`, `--page-w`, `--page-w-wide`). |
| `children` | node | | One `Page` per route. |

- States: centred with a 16 px gutter, 24 px from 768 px, and 24 px top padding. The sign-in column uses a single soft surface from 600 px and keeps every action at least 44 px tall.
- Example: `<Page width="narrow"><PageHeader title="About" /></Page>`

## Logo
- File: `src/ui/Logo.jsx` (+ `Logo.css`)
- Status: built (#849)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `size` | `md` \| `lg` | `md` | 24 px or 48 px square. |

- States: none. Inline SVG drawn from the same artwork as `public/logo.svg`; decorative (`aria-hidden`), so the app name must sit next to it. Shown in the page header of a page without a Back link (name hidden under 360 px), above the sign-in heading and on the loading screen, and on the signed-out shared preview and sign-in draft screens (`BrandLink`). Where it goes on each kind of screen, and where it never goes: the style guide, "Logo".
- Example: `<Logo size="lg" />`

## BrandLink
- File: `src/ui/BrandLink.jsx` (+ `BrandLink.css`)
- Status: built (#871)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| none | | | The `md` `Logo` and the app name as one link to `/`. |

- States: none. The name shows from 360 px; under 360 px it stays for screen readers only. Used on the signed-out shared preview and the draft screen that asks for sign-in. The header bar has its own link (`PageHeader`).
- Example: `<BrandLink />`

## Hero
- File: `src/ui/Hero.jsx` (+ `Hero.css`)
- Status: built (sign-in page)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `title` | string | required | The app name, as the page `h1`. |
| `tagline` | string | | One short sentence under the title. |
| `points` | `[{ icon, text }]` | `[]` | At most 3; `icon` is an `Icon` name, `text` at most 40 characters. |

- States: none. Centred column. The `Logo` (48 px) and the title share one line (`ui-hero__brand`, no wrap; it mirrors in right-to-left); the tagline and points sit below; text has `dir="auto"`. Used only on a signed-out screen.
- Example: `<Hero title="X Thread Draft Tool" tagline="Draft X threads. Nothing is posted to X." points={[{ icon: 'lock', text: 'Lock a draft: your browser encrypts it' }]} />`

## BrandMark
- File: `src/ui/BrandMark.jsx` (+ `BrandMark.css`)
- Status: built (sign-in page)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `name` | `github` \| `x` | required | The provider's official mark, one filled path. |

- States: none. 20 px, pure black or white only (`--color-brand-mark`, flipped to `--color-brand-mark-on-accent` on a primary button), never mirrored, redrawn or recoloured; decorative (`aria-hidden`). Use it through `Button` `brand`, only on a button that signs in with that provider.
- Example: `<Button variant="primary" size="lg" brand="github">Sign in with GitHub</Button>`

## PageHeader

In the draft editor, keep the title and actions on the same measure as the thread. At large text sizes, allow the title to wrap onto its own line. The sticky area is measured so keyboard navigation and the post outline clear the header.

- File: `src/ui/PageHeader.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `title` | string | | The `h1`. |
| `subtitle` | string | | Soft text under the title. |
| `back` | `{ to, label }` | | A ghost button that links back. |
| `actions` | node | | Goes into the AppBar (header from 768 px, bottom bar on phones). |
| `menu` | boolean | `true` | Shows the menu button. |
| `bar` | boolean | `true` | `false` drops the menu and the bar (sign-out). Use it on screens for a signed-out visitor: sign-in, a draft that needs sign-in, the shared preview. |
| `sticky` | boolean | `false` | Stays at the top while the page scrolls, with a bottom border. |
| `titleSlot` | node | | Replaces the `h1` (for example the editor's title input). |
| `status` | node | | Shown below the title (for example the editor's save status). |
| `barStatus` | node | | A badge drawn in the bar, after the Back link (the editor's save status with the flag `slim_header` on). |
| `compact` | boolean | `false` | The title (or `titleSlot`) sits in the bar after the Back link, cut with an ellipsis; a title input that is switched off there has no box. The editor's mark mode with the flag `slim_header` on. |
| `below` | node | | Rendered last inside the header, under the status, so it stays with a `sticky` header (the editor's mark mode toolbar). |
| `layout` | `right` \| `left` | the flag | Overrides the feature flag `header` (`user.flags.header` of `/api/auth/me`, #961), which chooses the bar's order; with neither, `right`. `right`: logo and name (or Back), actions, the menu button last; the drawer opens on the inline end edge. `left` (#961): the menu button first, its glyph on the content's start edge, then the logo on a soft mount with the name on two lines and a running stitch under it (or Back), then the actions; the drawer opens on the inline start edge. Any other value is `right`. A page does not pass it. |

- States: `sticky` keeps the header at `--z-sticky`. Title 24 px, 28 px from 768 px. Minimum height 64 px. The Admin badge is in the menu drawer, never in the bar, in both layouts. `left` brand states: hover (a `--space-1` ring of `--color-accent-soft` around the mount), pressed, focus-visible (a solid focus ring around the link; the stitch hides); under 360 px only the mount and logo show. Order of the bar and what never goes in it: the style guide, "Header bar".
- Example: `<PageHeader title="Changelog" subtitle="Version 1.2, deployed today" back={{ to: '/', label: '← Back to drafts' }} />`

## Section
- File: `src/ui/Section.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `title` | string | required | The heading. The section is labelled by it. |
| `description` | string | | Soft text under the heading. |
| `actions` | node | | Shown at the end of the heading row. |
| `children` | node | | The content, 16 px apart. |
| `headingLevel` | 2 \| 3 \| 4 | `2` | Heading size: 20, 18 or 16 px. |

- States: none. The section is a `region` labelled by its heading.
- Example: `<Section title="Server" description="The version the server runs now.">…</Section>`

## Card
- File: `src/ui/Card.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `children` | node | | |
| `padding` | `md` \| `none` | `md` | `md` is the card padding (16, 20 from 768 px). |
| `tone` | `default` \| `raised` | `default` | `raised` uses the raised surface and a small shadow. |

- States: a heading inside a card is 18 px, semibold.
- Example: `<Card><h3>Fixed the editor</h3><p>Saved on every change.</p></Card>`

## Stack
- File: `src/ui/Stack.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `gap` | `1` \| `2` \| `3` \| `4` \| `6` \| `8` | `3` | A space token step (4 px grid). |
| `as` | element name | `div` | The element to render. |
| `children` | node | | |

- States: none. A column. The only way to space siblings vertically.
- Example: `<Stack gap={4}>…</Stack>`

## Inline
- File: `src/ui/Inline.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `gap` | `1` \| `2` \| `3` \| `4` \| `6` \| `8` | `2` | A space token step. |
| `align` | `start` \| `center` \| `end` \| `between` | `start` | Along the row. |
| `wrap` | boolean | `true` | Children wrap onto a new line. |
| `equal` | boolean | `false` | Every child gets the same width (a group of choices). |

- States: none.
- Example: `<Inline align="end" equal>…</Inline>`

## Button
- File: `src/ui/Button.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `variant` | `primary` \| `secondary` \| `ghost` \| `danger` \| `danger-quiet` | `secondary` | One `primary` per screen. |
| `size` | `sm` \| `md` \| `lg` | `md` | 36 (44 on touch), 44 or 52 px high. |
| `icon` | icon name | | Shown before the label. |
| `brand` | `github` \| `x` | | A `BrandMark` before the label instead of an icon (sign-in buttons only). |
| `mirror` | boolean | `false` | Flips the icon in right-to-left text (the Back link). |
| `loading` | boolean | `false` | Same width; a spinner replaces the icon; clicks ignored; `aria-busy`. |
| `loadingLabel` | string | the label | Shown while loading. |
| `disabled` | boolean | `false` | Native disabled. |
| `disabledReason` | string | | Keeps the button focusable (`aria-disabled`) and shows the reason as help text. |
| `fullWidth` | boolean | `false` | Full width of its container. |
| `type` | `button` \| `submit` \| `reset` | `button` | |
| `to` | route | | Renders a link that looks like a button. |
| `href` | URL | | Renders an anchor that looks like a button. |
| `ariaLabel` | string | | The accessible name when the visible label is not enough (for example "Revoke access for <app>"). |
| `title` | string | | The tooltip. A `disabledReason` takes its place. |
| `haspopup` | `menu` | | The button opens a menu: sets `aria-haspopup`. Used by `Menu`. |
| `expanded` | boolean | | Whether that menu is open: sets `aria-expanded`. |
| `controls` | string | | The `id` of the menu it opens: sets `aria-controls`. |
| `ariaCurrent` | `page` | | Marks the link of the open page: sets `aria-current`; a ghost button gets the soft accent background and an accent edge on the inline start (#551). |
| `onClick` | function | | |

- States: default, hover (only where hover exists), pressed (scale 0.98), focus-visible (the base focus ring), disabled (half opacity), loading, disabled with reason.
- Example: `<Button variant="primary" onClick={save}>Save</Button>`

## IconButton
- File: `src/ui/IconButton.jsx`
- Status: built (used by the editor posts, Task 9)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `icon` | icon name | required | |
| `label` | string | required | `aria-label` and the tooltip. |
| `variant` | `ghost` \| `secondary` \| `danger` | `ghost` | `danger` uses the danger colour (only for an action that can be undone or asks first). |
| `pressed` | boolean | | A toggle: sets `aria-pressed` and shows the pressed colour. |
| `expanded` | boolean | | A disclosure button (the menu): sets `aria-expanded`. |
| `controls` | string | | The `id` of the element it opens: sets `aria-controls`. |
| `haspopup` | `dialog` \| `menu` | | The button opens a dialog or menu: sets `aria-haspopup`. |
| `loading` | boolean | `false` | The spinner replaces the icon, same size, `aria-busy`, clicks ignored. |
| `disabled` | boolean | `false` | |
| `disabledReason` | string | | As in Button. |
| `mirror` | boolean | `false` | Flips the icon in right-to-left text (the carousel's previous and next). |
| `handleProps` | object | | Spread on the `button` before the props above (a drag handle's dnd-kit listeners and attributes). |
| `onClick` | function | | |
| `ref` | ref | | Forwarded to the `button`, so a caller can return focus to it (the menu does). |

- States: always 44 x 44. Hover, pressed, focus-visible, disabled, pressed.
- Example: `<IconButton icon="menu" label="Menu" onClick={open} />`

## Menu
- File: `src/ui/Menu.jsx` (+ `Menu.css`)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `trigger` | `{ label, icon?, iconOnly?, variant, disabled?, disabledReason?, loading?, title? }` | required | The button that opens the menu; `icon` is an `Icon` name; the other fields go to `Button`. `iconOnly` renders an `IconButton` named by `label` (needs `icon`). |
| `items` | `[{ label, onSelect, icon?, keepOpen?, tone?, description?, disabled? }]` | required | One `menuitem` each, keyed by index. `icon` is an `Icon` name at the item's end, in the success colour (the tick of a copied item). `keepOpen` leaves the menu open after the item is chosen, unless `onSelect` answers `false`. A `disabled` item is skipped by the arrow keys. `tone: 'danger'` colours the label; `description` is soft text under it. |
| `title` | string | | Soft heading above the list (for example "Link valid for"); names the menu. Without it the menu is named by the trigger's label. |
| `anchored` | boolean | `false` | Below 768 px too, a popover next to the trigger instead of the sheet. For a trigger inside the page (a post's Copy); a trigger in the bottom bar keeps the sheet. |

- States: from 768 px (at every width with `anchored`) a popover 8 px under the trigger, or above it when only that side has room, aligned to its inline end, `--menu-w` wide; it never leaves the screen and scrolls inside when it is too long. Below 768 px a sheet fixed above the phone bar. Opening takes away the toast on screen, which would cover the items. Opening moves focus to the first item. Arrow keys move (wrapping), Home and End jump to the ends, Tab moves on and closes it (focus leaving the menu closes it), and a press outside closes it, Escape closes and gives focus back to the trigger. The trigger has `aria-haspopup="menu"` and `aria-expanded`.
- Example: `<Menu trigger={{ label: 'Export', icon: 'export', variant: 'secondary' }} items={[{ label: 'Copy all text', onSelect: copy }]} />`

## Banner
- File: `src/ui/Banner.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `tone` | `info` \| `success` \| `warning` \| `danger` | `info` | Soft background and a border in the tone colour. |
| `title` | string | | Bold first line. |
| `children` | node | | The message. The text colour never changes with the tone. |
| `actions` | node | | Buttons at the end. |
| `role` | `status` \| `alert` \| `none` | `status` | Use `alert` for errors and `none` for a static note (no live region). |
| `sticky` | boolean | `false` | Fixed to the top of the screen above the page (`--z-bar`), square corners. One per app: the "Viewing as" bar (`src/components/ViewAsBar.jsx`, #291). |

- States: none. The tone is also said in the words of the message (colour is never the only signal).
- Example: `<Banner tone="danger" role="alert">Could not load the changelog.</Banner>`

## RetryBanner
- File: `src/ui/RetryBanner.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `onRetry` | function | required | Runs when "Try again" is pressed. |
| `children` | node | | What did not load, in one sentence. |

- States: none. A danger `Banner` with `role="alert"` and a small "Try again" button. For data that did not load.
- Example: `<RetryBanner onRetry={load}>Could not load the users.</RetryBanner>`

## DescriptionList
- File: `src/ui/DescriptionList.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `items` | `[{ term, value }]` | required | `value` is text or a node. |
| `columns` | `1` \| `2` \| `3` | `1` | Two columns start at 768 px. In SideLayout they depend on available space, and three columns display the summary counts. |

- States: the term is soft text; a long value breaks anywhere.
- Example: `<DescriptionList items={[{ term: 'Commit', value: sha }]} />`

## SignupChart
- File: `src/ui/SignupChart.jsx` (+ `SignupChart.css`)
- Status: built (admin statistics)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `days` | `[{ day, signups }]` | required | Up to seven UTC dates, oldest first, including days with zero signups. |

- States: each day has a visible count and date. Empty input produces no chart. The full 30-day table stays available below.
- Example: `<SignupChart days={stats.signups_by_day.slice(-7)} />`

## Skeleton
- File: `src/ui/Skeleton.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `lines` | number | `3` | Number of bars. |
| `variant` | `text` \| `row` \| `card` | `text` | Bar height: text line, a control row, a card. |

- States: shimmer; the shimmer stops under reduced motion (its time is 0 in the tokens). `aria-busy` is set; one "Loading…" text is read by screen readers.
- Example: `<Skeleton variant="card" lines={2} />`

## Field
- File: `src/ui/Field.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `label` | string | required | Shown above the control, 14 px semibold, linked to it. |
| `help` | string | | Soft text under the control; linked as its description. |
| `error` | string | | Danger text under the control; the control gets `aria-invalid`. |
| `children` | one control | required | An `Input` or a `Select`. They read the id and state from the Field. |

- States: label above the control; in a row (`Inline`) from 600 px a Field takes its share of the row, under 600 px it takes the full width. In a column it is as tall as its content (#551).
- Example: `<Field label="Token name"><Input value={name} onChange={setName} /></Field>`

## Input
- File: `src/ui/Input.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value` | string | required | The text. |
| `onChange` | function | required | Gets the new text, not the event. |
| `type` | string | `text` | |
| `placeholder` | string | | Soft text; never the only label. |
| `maxLength` | number | | |
| `dir` | `auto` \| `ltr` \| `rtl` | `auto` | Typed Hebrew runs right to left. |
| `disabled` | boolean | `false` | Half opacity, `not-allowed`. |
| `ariaLabel` | string | | The accessible name, when there is no `Field` label (the editor's title). |
| `autoFocus` | boolean | `false` | Focuses the box on mount (the tweet URL box, shown when the embed button is pressed). |

- States: hover (only where hover exists), focus (accent border; the focus ring is the base one), invalid (inside a Field with `error`), disabled. 44 high, 16 px text.
- Example: `<Input value={name} maxLength={100} onChange={setName} />`

## Textarea
- File: `src/ui/Textarea.jsx` (+ `Textarea.css`)
- Status: built (the writing rule form)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value` | string | required | The text. |
| `onChange` | function | required | Gets the new text, not the event. |
| `maxLength` | number | | |
| `dir` | `auto` \| `ltr` \| `rtl` | `auto` | Typed Hebrew runs right to left. |
| `spellCheck` | boolean | | Given to the box as it is. |
| `autoCapitalize` | string | | Given to the box as it is (`off` for a list of words). |

- States: the same as Input. At least 88 px high; it grows with its text where the browser has `field-sizing`, else it shows three lines and scrolls inside.
- Example: `<Field label="Question"><Textarea value={question} onChange={setQuestion} /></Field>`

## Select
- File: `src/ui/Select.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value` | string | required | The value of the chosen option (text). |
| `onChange` | function | required | Gets the chosen value as text. |
| `options` | `[{ value, label }]` | required | `value` is text. |
| `disabled` | boolean | `false` | |
| `ariaLabel` | string | | Names a standalone selector, including Admin section. A Field supplies a visible label and linked help or error text. |

- States: the same as Input. A native select, so phones keep their own picker.
- Example: `<Select value="7" options={[{ value: '7', label: '7 days' }]} onChange={setDays} />`

## CopyButton
- File: `src/ui/CopyButton.jsx` (+ `CopyButton.css`)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `text` | string | | Written to the clipboard when `action` is not given. |
| `label` | string | `Copy` | Name and tooltip; verb first, then the object ("Copy post 2"). |
| `action` | function | | Replaces the clipboard write; may be async. |
| `onFail` | function | | Called when the copy throws; the page shows a danger toast. |

- States: an `IconButton` (44 x 44). After a successful copy, for 2 s: icon `check`, label "Copied", same size, and a polite live region says "Copied".
- Example: `<CopyButton text={post.text} label="Copy post 2" onFail={showFailure} />`

## CodeBlock
- File: `src/ui/CodeBlock.jsx` 
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `code` | string | required | Shown in mono text, left to right. Long values break anywhere. |
| `copyLabel` | string | | When set, an icon-only `CopyButton` with this label sits at the end (under the text on phones). |
| `onCopyFail` | function | | Called when the clipboard refuses; the page says what to do by hand. |

- States: see `CopyButton`; a failed copy calls `onCopyFail`.
- Example: `<CodeBlock key={token} code={token} copyLabel="Copy" onCopyFail={() => setFailed(true)} />`

## List
- File: `src/ui/List.jsx` (also exports `ListItem`)
- Status: built
- Props (`List`):

| Prop | Type | Default | Notes |
|---|---|---|---|
| `children` | `ListItem` elements | required | Rows with 1 px dividers. Use a `Card` with `padding="none"` or put them directly in `ThreadLibrary`. |

- Props (`ListItem`):

| Prop | Type | Default | Notes |
|---|---|---|---|
| `title` | string | required | 18 px semibold; `dir="auto"` for user text. |
| `to` | string | | A route. The title becomes a link and the whole row is clickable; the actions keep their own buttons (stretched link). |
| `onOpen` | function | | Receives the title link's click or keyboard activation before navigation. |
| `linkRef` | ref | | A reference to the title link for returning focus to the same row. |
| `meta` | node[] | `[]` | Soft 14 px text items with 12 px gaps (no separators). |
| `badge` | node | | A `Badge`, shown beside the title. |
| `actions` | node | | Buttons at the end of the row; under them on phones. |
| `actionsInline` | boolean | `false` | Keeps one small action (a `Switch`) beside the text on phones too. |
| `children` | node | | More content under the meta (for example a `CodeBlock`). |

- States: a row with `to` gets a hover background and a focus ring around the row when its link has keyboard focus. Under 600 px the actions take their own row, end-aligned.
- Example: `<List><ListItem title={token.name} meta={['Created Nov 1']} badge={<Badge>Active</Badge>} /></List>`
- Link row example: `<ListItem title={draft.title} to={`/draft/${draft.id}`} actions={<Button variant="ghost" size="sm">Duplicate</Button>} />`

## ThreadLibrary
- File: `src/ui/ThreadLibrary.jsx` (+ `ThreadLibrary.css`)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `children` | node | required | Tabs and a list, loading rows, a retry banner or an empty state. |
| `continuation` | `{ title, excerpt, image?, to, onOpen }` | | An authorized draft from the current list. The optional image is a local owner path. |

- States: one list with independent row actions. Titles can wrap beside a mark count. From 768 px a side panel can resume the last opened draft. The newest unlocked draft is the fallback. Published, locked-only and view-as lists omit the panel.
- Example: `<ThreadLibrary continuation={recent}><Tabs {...tabs} /><List>{rows}</List></ThreadLibrary>`

## Badge
- File: `src/ui/Badge.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `tone` | `accent` \| `neutral` \| `success` \| `warning` \| `danger` | `neutral` | A soft background and its text colour. |
| `children` | string | required | The word; never colour alone. |
| `live` | boolean | `false` | Wraps the badge in `role="status"` so a change is announced. |

- States: none. 12 px semibold, full radius.
- Example: `<Badge tone="success">Active</Badge>`

## Dialog
- File: `src/ui/Dialog.jsx` (also exports `ConfirmProvider` and `useConfirm`)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `open` | boolean | required | Renders nothing when `false`. |
| `onClose` | function | | Called by Escape and the scrim. |
| `title` | string | required | The `h2`; names the dialog. |
| `description` | string | | Soft text under the title; linked as the description. |
| `children` | node | | More content between the text and the buttons. |
| `actions` | `[{ label, variant, onClick, autoFocus, disabledReason, loading, disabled, ariaLabel }]` | `[]` | Buttons; the one with `autoFocus` gets focus first. `ariaLabel` is the button's accessible name when it must say more than the label ("Remove word: <the word>"); it starts with the visible label (WCAG 2.5.3). Under 600 px they stack, the last one on top. |
| `dismissible` | boolean | `true` | `false` ignores Escape and the scrim. |
| `returnTo` | ref | | Where focus goes on close. Default: the element that had focus when it opened. |
| `placement` | `center` \| `sheet-start` \| `sheet-end` | `center` | `sheet-end` is the menu drawer: a full-height panel on the inline end edge, `--drawer-w` wide, mirrored under RTL. `sheet-start` is the same on the inline start edge (History). |
| `id` | string | | Set on the panel (the menu uses it for `aria-controls`). |

- States: rendered in a portal on `document.body`; `#root` is `inert` and the page does not scroll while open; Tab stays inside; Escape and the scrim close it; focus returns to the opener. Centred from 600 px, a bottom sheet below. `useConfirm()` returns `confirm({ title, body, confirmLabel, tone })`, which resolves `true` for the confirm button and `false` for Cancel, Escape or the scrim; a `danger` tone focuses Cancel. `ConfirmProvider` sits above the routes in `App.jsx`.
- Example: `<Dialog open={open} onClose={close} title="Delete?" actions={[…]} />`; to ask: `if (!(await ask({ title: 'Delete this draft?', body: 'Are you sure you want to delete this draft?', confirmLabel: 'Delete draft', tone: 'danger' }))) return`

## Checkbox
- File: `src/ui/Checkbox.jsx` (+ `Checkbox.css`)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `checked` | boolean | required | |
| `onChange` | function | required | Gets the new boolean, not the event. |
| `disabled` | boolean | `false` | |
| `ariaLabel` | string | optional | Accessible name including the mark and post when the visible text repeats. |
| `children` | node | | The label text; the whole row (44 px high) is the click target. |

- States: native box (keyboard and screen readers work), accent colour, focus ring, disabled.
- Example: `<Checkbox checked={saved} onChange={setSaved}>I saved it</Checkbox>`

## Switch
- File: `src/ui/Switch.jsx` (+ `Switch.css`)
- Status: built (the list of writing rules)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `checked` | boolean | required | |
| `onChange` | function | required | Gets the new boolean. The change is saved at once; a form uses `Checkbox`. |
| `label` | string | required | The accessible name, with the object ("Use rule: No dashes"). |
| `busy` | boolean | `false` | A change is being saved: half opacity, `aria-disabled`, clicks ignored, focus kept. |

- States: a `role="switch"` button, 44 x 44. Off: an outline, the thumb at the inline start; on: filled with the accent colour, the thumb at the inline end, so colour is not the only signal. Swatches that do not fit scroll sideways. Hover, focus-visible, busy.
- Example: `<Switch label="Use rule: No dashes" checked={rule.enabled} onChange={turn} />`

## SegmentedControl
- File: `src/ui/SegmentedControl.jsx` (+ `SegmentedControl.css`)
- Status: built (the theme choice in the menu drawer)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `legend` | string | required | The fieldset legend, shown above the segments. |
| `value` | string | required | The checked option's value. |
| `options` | `[{ value, label }]` | required | One segment each. |
| `onChange` | function | required | Called with the new value. |
| `disabled` | boolean | `false` | Disables the native fieldset while a change is pending. The saved option remains visible. |
| `orientation` | `row` \| `column` | `row` | `column` stacks the segments (inside the drawer). |
| `help` | string | | One soft line under the segments, linked as the fieldset's description. The admin flags page uses it for a flag listed for removal (#975a). |

- States: a radio group with native radios, so the arrow keys move between segments; each segment is at least 44 px high; the focus ring shows on the segment; the checked segment has the accent soft background.
- Example: `<SegmentedControl legend="Theme" orientation="column" value={value} onChange={setValue} options={[{ value: 'light', label: 'Light' }]} />`

## MarkerColor
- File: `src/ui/MarkerColor.jsx` (+ `MarkerColor.css`)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value`, `onChange` | string, function | required | Editable hex value and change handler. |
| `markers` | array | required | Active markers and replacements used for local colour suggestions. |
| `editing`, `slot` | string | optional | Exclude the marker itself from reuse messages. |
| `sample`, `underline` | string | optional | Live text and underline. `MarkerSample` renders the same treatment for a saved marker. |

- Example: `<MarkerColor value={color} onChange={setColor} markers={markers} sample={name} />`

## SwatchPicker

Keep the active sample visible when a marker is added, the keyboard selection moves or the available width changes. Scroll only the strip. The writer’s text stays at the same position.

- File: `src/ui/SwatchPicker.jsx` (+ `SwatchPicker.css`)
- Status: built (the mark mode toolbar)
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `legend` | string | required | The fieldset legend, visually hidden, read by screen readers. |
| `value` | string | required | The checked option's value: a mark kind id from `src/utils/markKinds.js`, which picks the colour and underline of the sample. A saved account marker carries its own colour and its slot's underline. |
| `options` | `[{ value, label, sample?, color?, underline? }]` | required | One swatch each. The label names the radio and is not drawn. `sample` is the cell's text, "Aa" by default (a marker's initials, `swatchOptions` of `markKinds.js`). |
| `onChange` | function | required | Called with the new value. |

- States: a radio group with native radios, so the arrow keys move between swatches. A swatch is a 44 x 44 cell with no gap to the next; inside it is "Aa" (`aria-hidden`) on the kind's background with the kind's underline style, so colour is not the only signal. Hover (inside `@media (hover: hover)`) draws a `--color-border` ring; checked draws a `--border-width-strong` `--color-accent` ring around the sample; focus-visible draws the base focus ring on the cell. No disabled or loading state: the picker is always usable.
- Example: `<SwatchPicker legend="Mark colour" value="hebrew" onChange={setKind} options={[{ value: 'hebrew', label: 'Fix the Hebrew' }]} />`

## Toast
- File: `src/ui/Toast.jsx` (exports `ToastProvider` and `useToast`)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `message` | string | required | Argument of `toast({ message, tone })`. |
| `tone` | `neutral` \| `success` \| `danger` | `neutral` | `danger` uses `role="alert"` and stays until closed. |
| `children` | node | | `ToastProvider` only: wrap the routes, so a toast survives a navigation. |

- States: one toast at a time, above the phone bar; success and neutral go away after 4 s; danger has a Close button. Any toast goes when a `Menu` opens (`useDismissToast`). The two live regions are mounted empty at start.
- Example: `<ToastProvider>…</ToastProvider>`; to show one: `toast({ message: 'Thread copied!', tone: 'success' })`

### Toast with the Components flag (Rare UI)
- File: `src/ui/rare/Toast.jsx` (flag on, `xt-kit` = `rare`: the provider mounts it and sends every `toast()` call to it; before it is mounted, calls show the plain toast above). Copied from Rare UI's `components/ui/toast.tsx` (`sonner` 2.0.8, pinned; MIT).
- Status: built (#406 Task K4)
- Same API: `toast({ message, tone })` with `success`, `danger` or neutral; the 15 call sites do not change.
- States: one toast at a time, at the bottom centre above the phone bar (`--toast-inset` in `src/styles/tokens.css`). Success and neutral show `role="status"` and go away after 4 s; danger shows `role="alert"`, stays until its Close button is pressed, and that button is 44 px and always visible (also on touch screens). Icons draw in; reduced motion shows them at once. The card is rounded (`--radius-lg`), with tokens for every colour; no clip paths or inline styles.
- Not in this version: Undo, loading toasts, the info and warning tones.
- Loads in its own chunk (with `sonner` and the Rare kit CSS). The plain toast shows until it is mounted; no layout moves, because the stack is fixed.

## Tabs
- File: `src/ui/Tabs.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `label` | string | required | The tab list's accessible name. |
| `tabs` | `[{ id, label, count? }]` | required | One tab each. A `count` is shown as " (3)" in soft text, so the name stays "Drafts (3)". |
| `value` | string | required | The `id` of the selected tab. |
| `onChange` | function | required | Called with the `id` when a tab is clicked or reached with the arrow keys. |

- States: `role="tablist"`, `role="tab"`, `aria-selected`; the selected tab has the 2 px accent underline and is the only tab in the tab order. Arrow keys move and select (Left and Right swap in RTL), Home and End jump to the ends. Every tab is at least 44 px high.
- Example: `<Tabs label="Threads" tabs={[{ id: 'drafts', label: 'Drafts', count: 3 }, { id: 'published', label: 'Published', count: 0 }]} value={tab} onChange={setTab} />`

## EmptyState
- File: `src/ui/EmptyState.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `title` | string | required | Shown as an `h2`, centred. |
| `description` | string | | One soft line under the title. |
| `action` | node | | One button, under the text. |

- States: none of its own. 48 px of room around the text.
- Example: `<EmptyState title="No drafts yet" action={<Button variant="primary">New draft</Button>} />`

## ThemePicker
- File: `src/ui/ThemePicker.jsx` (flag on: `src/ui/rare/ThemeSelector.jsx`, from Rare UI)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `legend` | string | required | Shown above the choices; names the group. |
| `value` | string | required | The chosen theme. |
| `options` | `[{ value, label }]` | required | `value` is `light`, `dark` or `system`. |
| `onChange` | function | required | Called with the new value. |

- States: flag off (default): a `SegmentedControl` in a column. Flag on (`xt-kit` = `rare`, Feature flags > Components): Rare UI's theme selector, a 4:3 preview per theme drawn from the colour tokens in that scheme (`data-color-scope`), Match device split light and dark; radios with arrow keys (mirrored in right-to-left), Home and End; a 2 px accent ring on the chosen one. Loads in its own chunk; the segmented control shows until then.
- Example: `<ThemePicker legend="Theme" value={value} options={[{ value: 'light', label: 'Light' }]} onChange={setValue} />`

## DeleteButton
- File: `src/ui/DeleteButton.jsx` (flag on: `src/ui/rare/DeleteButton.jsx`, from Rare UI)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `label` | string | required | The button's name ("Delete draft"). |
| `confirm` | `{ title, body, confirmLabel }` | required | The question: the dialog's title, sentence and yes button (flag off), or the panel's name, description and yes button (flag on). |
| `onConfirm` | function | required | Runs only after a yes. May return a promise; `false` or a rejection means it failed (flag on: the button goes back to idle; the caller shows the error). |
| `disabledReason` | string | | Shows the plain disabled Button with the reason (in both looks), so nothing can be deleted. Used while viewing as a user. |

- States: flag off (default): a `danger-quiet` small Button that opens the confirm dialog (Cancel focused). Flag on: Rare UI's delete button: a 44 px bin; a press widens it into a panel with Cancel (focused) and the yes button, both 44 px; Escape or Cancel keeps; after yes the bin is busy (`aria-busy`) until `onConfirm` settles; the check mark and "Deleted" show only on success, a failure goes back to idle; the lid and walls animate with motion, instant under reduced motion; mirrored in right-to-left. Loads in its own chunk; the Button shows until then.
- Example: `<DeleteButton label="Delete draft" confirm={{ title: 'Delete this draft?', body: 'Are you sure you want to delete this draft?', confirmLabel: 'Delete draft' }} onConfirm={remove} />`

## Count
- File: `src/ui/Count.jsx` (flag on: `src/ui/rare/AnimatedCounter.jsx`, from Rare UI)
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value` | number | required | The count shown first (the post's characters). |
| `max` | number | none | The limit after a slash ("/280"); shown as text, not animated. |

- States: flag off (default): plain text, `120/280`. Flag on (`xt-kit` = `rare`, Feature flags > Components): the value's digits roll to the new value (a spring, 0.6 s); the number is read once through a sr-only span; the rolling digits are aria-hidden; not a live region; the value sits in a left-to-right box so Hebrew text keeps `120/280` in order. Under the over-limit colour of `.char-counter`, the counter inherits it. Reduced motion: the digits change at once. Loads in its own chunk; the plain text shows until then.
- Tokens: `--counter-line` (one digit's height) and `--mask-counter-fade` (the top and bottom fade, alpha only) in `src/styles/tokens.css`.
- Example: `<Count value={count} max={280} />`

## Table
- File: `src/ui/Table.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `caption` | string | required | Names the table; shown as soft text above it. |
| `columns` | `{ key, label, compact? }[]` | required | The first column names each row. Short counts marked compact share one labeled line on phones. |
| `rows` | object[] | required | One object per row, with the column keys. |
| `rowKey` | function | first column | Returns a stable unique key if the first value can repeat. |

- States: two columns stay tabular on phones. Wider tables switch to labeled rows when the content area has less than 52 em. Row and column headers stay in the table and the caption spans the full width.
- A table wider than its column scrolls inside a focusable region named by the caption, never the page (#551).
- Example: `<Table caption="Signups" columns={[{ key: 'day', label: 'Day' }, { key: 'n', label: 'Signups' }]} rows={rows} />`

## SideLayout
- File: `src/ui/SideLayout.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `side` | node | required | The menu. Sits at the inline start from 768 px, above the content below that. |
| `children` | node | | The page content. |

- States: a native Select above the content on phones or at large text sizes. A sticky column of Buttons appears from 768 px when the layout has at least 36 em.
- Give the Select and Buttons the same destinations. Keep the open page selected and set `ariaCurrent="page"` on its link. Only the visible choice is in the tab order.
- Example: `<SideLayout side={<nav>…</nav>}><Section title="Statistics" /></SideLayout>`

## LoadBoundary
- File: `src/ui/LoadBoundary.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `children` | node | required | A `Suspense` with a `React.lazy` part inside. |
| `fallback` | node | `ReloadNotice` | Shown when the lazy file fails to load. Rare UI parts pass the current component. |

- Why (#551): after a deploy, an open tab asks for a file of the build before. The service worker keeps the old build's
  files for a week (`public/sw-keep-assets.js`), the admin area's too for the admin; a file it does not have is gone from the host too, the import fails, and without a boundary React removes the whole page. React keeps a failed import, so only a reload helps.
- Only a failed load (the import error of Chrome, Firefox or Safari) shows the fallback. Any other error is thrown on to
  `RootBoundary`.
- `ReloadNotice`: a warning `Banner` (role alert) with a Reload button; Reload waits for the new service worker (`reloadToNewest`).
- Example: `<LoadBoundary fallback={current}><Suspense fallback={current}><RareThemeSelector /></Suspense></LoadBoundary>`

## RootBoundary
- File: `src/ui/RootBoundary.jsx`
- Status: built
- Props:

| Prop | Type | Default | Notes |
|---|---|---|---|
| `children` | node | required | The whole app, wrapped once in `src/main.jsx`. |

- Also exports `Recovering`: renders nothing and calls `window.xtRecover(true)`. The admin area uses it as its `LoadBoundary` fallback.
- Why: React removes the whole tree on an error no boundary catches, so a render or effect error left a blank page. Here the
  page loads again by itself. The person is never asked to reload. It hands the error to `window.reportError`,
  so the error reports see it (`docs/plans/front-end-monitoring.md`).
- `xtRecover` is in the `index.html` script, which also calls it when the main script fails to load or nothing is drawn 5 s after
  load. Tries wait 0, 1, 3, 10, then 30 s each; the first waits for the new service worker, the second drops the saved copy of the app
  once the server answers. Leaving the failed page (Back) calls the reload off.
  Each try leaves its cause in sessionStorage (`xt-start-failed`), which `src/utils/monitoring.js` reports once the app opens. After 1 s it says "Opening the app…"; from the fourth try, that it keeps trying, with a link to the drafts.
- Example: `<RootBoundary><App /></RootBoundary>`
