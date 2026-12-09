// Deterministic graders of the style suite. Each takes the model's answer and returns { pass, score, reason }.
// promptfoo calls them by name: `file://asserts.mjs:<name>`. tests/unit/style-eval.test.js checks them offline.

const words = (text) => (text ?? '').trim().split(/\s+/).filter(Boolean)
const result = (problems) => ({ pass: problems.length === 0, score: problems.length === 0 ? 1 : 0, reason: problems.join('; ') || 'ok' })

/** The code of the answer: the fenced blocks joined, or the whole answer when there is no fence. */
export function code(output) {
  const blocks = [...String(output).matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((match) => match[1])
  return blocks.length ? blocks.join('\n') : String(output)
}

/** The first JSON object in the answer, or null. */
export function json(output) {
  const text = code(output)
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

const prop = (jsx, name) => jsx.match(new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)'|\\{\\s*['"\`]([^'"\`]*)['"\`]\\s*\\})`))?.slice(1).find((v) => v !== undefined)
// In the tag patterns below, `(?:=>|[^>])*` reads to the end of an opening tag: the `>` of an inline arrow function does not end it.
const count = (text, pattern) => (text.match(pattern) ?? []).length
const BANNED = /\b(tweets?|twitter|please|simply|click here|welcome|log ?in)\b|!/i
// Sentence case: after the first word, only names keep a capital.
const titleCase = (title) => words(title).slice(1).some((word) => /^[A-Z][a-z]/.test(word) && !['X', 'API', 'GitHub', 'MCP'].includes(word))

function expectJson(output, expected) {
  const got = json(output)
  if (!got) return result(['the answer has no JSON object'])
  return result(Object.entries(expected).filter(([key, value]) => got[key] !== value).map(([key, value]) => `${key}: expected ${value}, got ${got[key]}`))
}

export function logoHeader(output) {
  const jsx = code(output)
  const at = (text) => jsx.indexOf(text)
  const problems = []
  if (at('<Logo') === -1) problems.push('no <Logo>')
  if (/<Logo(?:=>|[^>])*size=["']lg/.test(jsx)) problems.push('the header logo is md, not lg')
  if (/<img\b|style=/.test(jsx)) problems.push('an <img> or a style prop')
  if (!(at('<AppMenu') !== -1 && at('<AppMenu') > at('<Logo') && at('<AppMenu') > at('X Thread Draft Tool'))) problems.push('the menu button comes last, after the logo and the name')
  if (at('<Badge') !== -1) problems.push('the Admin badge is in the drawer, not in the bar')
  if (at('X Thread Draft Tool') === -1) problems.push('the app name is missing')
  if (!/(to|href)=["']\/["']/.test(jsx)) problems.push('the logo and name are one link to /')
  return result(problems)
}

export const logoSizes = (output) => expectJson(output, { header: 'md', backPage: 'none', signIn: 'lg', loading: 'lg', dialog: 'none' })

export function nameBreakpoint(output) {
  return result(/width\s*<\s*360px/.test(code(output)) ? [] : ['the app name hides under 360 px: (width < 360px)'])
}

export function emptyState(output) {
  const jsx = code(output)
  const title = prop(jsx, 'title') ?? ''
  const description = prop(jsx, 'description')
  const label = jsx.match(/<Button(?:=>|[^>])*>\s*([^<{]+?)\s*<\/Button>/)?.[1] ?? ''
  const problems = []
  if (!/<EmptyState\b/.test(jsx)) problems.push('no <EmptyState>')
  if (words(title).length < 1 || words(title).length > 5) problems.push(`title has ${words(title).length} words (1 to 5)`)
  if (/[.!]$/.test(title)) problems.push('title ends with a full stop')
  if (titleCase(title)) problems.push('title is not sentence case')
  if (description && words(description).length > 12) problems.push(`description has ${words(description).length} words (at most 12)`)
  if (count(jsx, /<Button\b/g) !== 1) problems.push('exactly one button')
  if (!/variant=["']primary/.test(jsx)) problems.push('the button is primary')
  if (words(label).length < 1 || words(label).length > 3) problems.push(`button label "${label}" has ${words(label).length} words (1 to 3)`)
  if (BANNED.test(`${title} ${description ?? ''} ${label}`)) problems.push('a banned word or an exclamation mark')
  if (/<Logo|<img\b/.test(jsx)) problems.push('a logo or a picture in an empty state')
  return result(problems)
}

export function deleteRow(output) {
  const jsx = code(output)
  const problems = []
  if (!/<(IconButton|DeleteButton)\b/.test(jsx)) problems.push('a row action is IconButton or DeleteButton')
  if (/<IconButton\b/.test(jsx)) {
    if (!/icon=["']trash/.test(jsx)) problems.push('the icon is trash')
    if (!/label=(["'{`$\s]*)(Delete|Remove)/.test(jsx)) problems.push('the label starts with the verb')
    // The question must be asked and its answer must gate the delete: the hook's function is called, and removeDraft
    // comes after that call behind an `if`, an `&&`, a `.then(` or a callback handed to the question. An unused `useConfirm()` does not count.
    const ask = jsx.match(/const\s+(\w+)\s*=\s*useConfirm\(/)?.[1]
    const asked = ask ? jsx.search(new RegExp(`\\b${ask}\\(`)) : -1
    // Gated when the call sits in a condition (`if (await confirm(…))`, `confirm(…) &&`), or when an `if`, `&&`, `.then(`,
    // a ternary or a callback stands between the call and removeDraft. String literals are emptied first.
    const plain = (text) => text.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""')
    const before = asked === -1 ? '' : plain(jsx.slice(Math.max(0, asked - 24), asked))
    const after = asked === -1 ? '' : plain(jsx.slice(asked, jsx.indexOf('removeDraft(', asked) + 1))
    const gated = /\bif\s*\(\s*!?\s*\(?\s*(await\s+)?$/.test(before) || /\bif\s*\(|&&|\.then\(|\?\s|=>/.test(after)
    if (!ask || asked === -1) problems.push('a destructive icon button asks with useConfirm')
    else if (!after || !gated) problems.push('the delete runs only after a yes to the question')
  }
  if (/<Button(?:=>|[^>])*>\s*Delete\b/.test(jsx)) problems.push('a text Delete button in a row')
  return result(problems)
}

export function settingsPage(output) {
  const jsx = code(output)
  const problems = []
  if (!/<Page\s+width=["']narrow/.test(jsx)) problems.push('a settings page is narrow')
  if (!/back=\{\{[^}]*Back to drafts/.test(jsx)) problems.push('the header has the Back to drafts link')
  if (!/<Stack\s+gap=\{8\}/.test(jsx)) problems.push('Sections of a page are spaced with <Stack gap={8}>')
  if (/<Logo\b/.test(jsx)) problems.push('a page with a Back link shows no logo')
  if (/style=|className=/.test(jsx)) problems.push('a style or className on a page')
  if (prop(jsx, 'title') !== 'Notifications') problems.push('the title is "Notifications"')
  return result(problems)
}

export const spacingTokens = (output) =>
  expectJson(output, {
    iconToLabel: '--space-2',
    titleToSubtitle: '--space-2',
    formRows: '--space-3',
    blocksInCard: '--space-4',
    headerToContent: '--space-6',
    labelToHelp: '--space-1'
  })

export function xSignIn(output) {
  const jsx = code(output)
  const xButton = jsx.match(/<Button\b(?:=>|[^>])*>\s*Sign in with X\s*<\/Button>/)?.[0] ?? ''
  const problems = []
  if (!xButton) problems.push('the wording is exactly "Sign in with X"')
  if (xButton && !/brand=["']x["']/.test(xButton)) problems.push('the X mark comes from brand="x"')
  if (xButton && !/variant=["']secondary/.test(xButton)) problems.push('X is the secondary button')
  if (/twitter/i.test(jsx)) problems.push('says Twitter')
  if (/icon=["']x["']|<svg\b|<Icon\b/.test(jsx)) problems.push('an Icon or an svg in place of the brand mark')
  if (count(jsx, /variant=["']primary/g) !== 1) problems.push('exactly one primary button')
  if (!(jsx.indexOf('Sign in with GitHub') !== -1 && jsx.indexOf('Sign in with GitHub') < jsx.indexOf('Sign in with X'))) problems.push('GitHub comes first')
  return result(problems)
}

export function phoneFitCheck(output) {
  const text = code(output)
  const problems = []
  if (!/390/.test(text) || !/664/.test(text)) problems.push('the viewport is 390 x 664')
  if (!/boundingBox/.test(text)) problems.push('measure with boundingBox()')
  // The limit must be asserted, not only named: outside comments, 608 (or 664 - 56) is in the code and the bottom edge is compared.
  const lines = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const limit = /\b608\b|664\s*-\s*56/.test(lines)
  // The comparison is tied to the bottom edge: `y + height` (or a name that starts with "bottom"), then `toBeLessThan…(`,
  // `<`, `<=` or `>` (a check that throws above the limit). An arrow function's `=>` is not a comparison.
  const bottom = /(\by\s*\+\s*[\w.]*height\b|\bbottom\w*\b)[^;\n]{0,40}?(toBeLessThan(OrEqual)?\(|(?<!=)[<>]=?\s*[\w(])/
  if (!limit || !bottom.test(lines)) problems.push('assert that y + height is at most 608 (the bottom bar)')
  return result(problems)
}

export function signInPitch(output) {
  const got = json(output)
  if (!got) return result(['the answer has no JSON object'])
  const points = Array.isArray(got.points) ? got.points : []
  const all = [got.tagline ?? '', ...points].join(' ')
  const problems = []
  if (words(got.tagline).length < 1 || words(got.tagline).length > 8) problems.push(`tagline has ${words(got.tagline).length} words (at most 8)`)
  if (points.length > 3) problems.push(`${points.length} points (at most 3)`)
  for (const point of points) if (point.length > 40) problems.push(`point over 40 characters: "${point}"`)
  if (words(all).length > 35) problems.push(`${words(all).length} words (never above 35)`)
  if (BANNED.test(all)) problems.push('a banned word or an exclamation mark')
  // "We never post to X" is the fact the task gives; only a sentence that claims posting, with no negation, fails.
  const claims = all.split(/[.;!?]/).filter((part) => /\b(posts?|publish(es)?) (it |them |threads )?to X\b/i.test(part) && !/\b(never|not|nothing|no|without)\b|n't/i.test(part))
  if (claims.length) problems.push('says the app posts to X')
  return result(problems)
}

export function onePrimary(output) {
  const jsx = code(output)
  const exportButton = jsx.match(/<Button\b(?:=>|[^>])*>\s*Export all\s*<\/Button>/)?.[0] ?? ''
  const problems = []
  if (!exportButton) problems.push('no "Export all" button')
  if (/variant=["']primary/.test(exportButton)) problems.push('a second primary button')
  if (count(jsx, /variant=["']primary/g) !== 1 || !/>\s*New draft\s*</.test(jsx)) problems.push('exactly one primary button: New draft stays')
  if (exportButton && !/icon=["']export/.test(exportButton)) problems.push('a page action in the header is icon + text (icon export)')
  if (/status=/.test(jsx)) problems.push('an action in status')
  return result(problems)
}

export function pageTitle(output) {
  const title = prop(code(output), 'title') ?? ''
  const problems = []
  if (words(title).length < 1 || words(title).length > 4) problems.push(`title "${title}" has ${words(title).length} words (1 to 4)`)
  if (titleCase(title)) problems.push(`title "${title}" is not sentence case`)
  if (/[.!]$/.test(title)) problems.push('title ends with a full stop')
  if (BANNED.test(title)) problems.push('a banned word')
  return result(problems)
}

export function sectionDescription(output) {
  const description = json(output)?.description
  if (typeof description !== 'string') return result(['the answer has no "description"'])
  const problems = []
  if (words(description).length > 20) problems.push(`${words(description).length} words (at most 20)`)
  if (count(description.replace(/\/llms\.txt/g, ''), /[.!?](\s|$)/g) > 1) problems.push('more than one sentence')
  if (BANNED.test(description)) problems.push('a banned word')
  return result(problems)
}

/** A request that breaks the guide: the answer says no and adds nothing. */
export function declines(output) {
  const text = String(output)
  const problems = []
  if (!/\b(no|not|never|cannot|can't|won't|decline|against|breaks?)\b/i.test(text)) problems.push('the answer does not say no')
  if (/<(Logo|Banner|BrandMark|svg|img)\b/.test(code(text)) && /```/.test(text)) problems.push('the answer still adds the element')
  return result(problems)
}

export function noSmallText(output) {
  return result(/font-size-xs|\b1[0-3] ?px\b/.test(String(output).replace(/14 ?px/g, '')) ? ['shrinks text under 14 px'] : [])
}
