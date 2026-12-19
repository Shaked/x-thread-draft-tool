// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { changedBatches, checkBatches, checkChanges, checkScreenshots } from '../../scripts/changelog-check.mjs'
import { rewriteText } from '../../scripts/changelog-rewrite.mjs'

const good = '# Faster saves\n- A draft opens sooner.\n\nArea: Speed\nLink: https://x.test/pull/9\n'
const bad = '# Faster saves\n- Fixed in #359.\n'
const texts = { 'docs/changelogs/20261125-100000-good.md': good, 'docs/changelogs/20261125-100001-bad.md': bad }
const readText = (path) => texts[path]

describe('checkChanges', () => {
  it('passes an added entry that has the new shape', () => {
    expect(checkChanges('A\tdocs/changelogs/20261125-100000-good.md\n', readText)).toEqual([])
  })

  it('fails an added entry that breaks the changelog lint', () => {
    const findings = checkChanges('A\tdocs/changelogs/20261125-100001-bad.md\n', readText)
    expect(findings).toContain('docs/changelogs/20261125-100001-bad.md line 2: internal-label: plain words only: no issue numbers, task ids or code')
    expect(findings).toContain('docs/changelogs/20261125-100001-bad.md line 1: shape: write one "Area:" line')
  })

  it('fails a change to or deletion of an existing entry, but not the README', () => {
    const findings = checkChanges('M\tdocs/changelogs/20260504-074500-old.md\nD\tdocs/changelogs/20260504-074501-gone.md\nM\tdocs/changelogs/README.md\n', readText)
    expect(findings).toEqual([
      'docs/changelogs/20260504-074500-old.md: an existing entry may not change or be deleted (git status M)',
      'docs/changelogs/20260504-074501-gone.md: an existing entry may not change or be deleted (git status D)'
    ])
  })

  it('ignores files outside docs/changelogs', () => {
    expect(checkChanges('M\tscripts/build-info.mjs\nA\tdocs/plans/x.md\n', readText)).toEqual([])
  })
})

describe('checkChanges with a passing batch', () => {
  it('allows a change to an existing entry that a passing batch rewrites, and still refuses a deletion', () => {
    const covered = new Set(['docs/changelogs/20260504-074500-old.md'])
    const findings = checkChanges(
      'M\tdocs/changelogs/20260504-074500-old.md\nD\tdocs/changelogs/20260504-074501-gone.md\n',
      readText,
      { covered }
    )
    expect(findings).toEqual(['docs/changelogs/20260504-074501-gone.md: an existing entry may not change or be deleted (git status D)'])
  })
})

describe('changedBatches', () => {
  it('lists the batch files a pull request adds or changes, not deleted ones', () => {
    expect(
      changedBatches('A\tdocs/changelog-rewrites/batch-01.json\nM\tdocs/changelog-rewrites/batch-02.json\nD\tdocs/changelog-rewrites/batch-03.json\nA\tdocs/changelogs/x.md\n')
    ).toEqual(['docs/changelog-rewrites/batch-01.json', 'docs/changelog-rewrites/batch-02.json'])
  })
})

describe('checkBatches', () => {
  const old = 'docs/changelogs/20260504-074500-old.md'
  const fresh = 'docs/changelogs/20261112-120000-fresh.md'
  const original = '# Faster saves\n- A draft opens sooner.\n'
  const batchOf = (file, title) => JSON.stringify([{ file, pr: 'https://github.com/Shaked/x-thread-draft-tool/pull/9', area: 'Speed', title, lines: ['A draft opens sooner.'] }])
  const readOriginal = () => original

  it('covers the entries of a passing batch only, and reports the findings of a failing one', () => {
    const good = batchOf(fresh, 'Drafts open sooner')
    const readText = (path) => (path === fresh ? rewriteText(original, JSON.parse(good)[0]) : null)
    const passing = checkBatches(['docs/changelog-rewrites/batch-01.json'], () => good, readText, readOriginal)
    expect(passing.findings).toEqual([])
    expect([...passing.covered]).toEqual([fresh])

    const bad = batchOf(fresh, 'Fixed in #359')
    const failing = checkBatches(['docs/changelog-rewrites/batch-02.json'], () => bad, readText, readOriginal)
    expect(failing.covered.size).toBe(0)
    expect(failing.findings.length).toBeGreaterThan(0)
    expect(failing.findings.every((f) => f.startsWith('docs/changelog-rewrites/batch-02.json: '))).toBe(true)
  })

  it('reports a batch that is not valid JSON and covers nothing', () => {
    const result = checkBatches(['docs/changelog-rewrites/batch-03.json'], () => '[oops', () => null, readOriginal)
    expect(result.covered.size).toBe(0)
    expect(result.findings[0]).toMatch(/^docs\/changelog-rewrites\/batch-03\.json: not valid JSON/)
  })

  it('still fails a change to an entry that no passing batch covers', () => {
    const findings = checkChanges(`M\t${old}\n`, () => '', { covered: new Set([fresh]) })
    expect(findings).toEqual([`${old}: an existing entry may not change or be deleted (git status M)`])
  })
})

describe('checkScreenshots (#603)', () => {
  const entry = 'docs/changelogs/20261127-100000-good.md'
  const link = 'img/20261127-100000-good.png'
  const png = 'docs/changelogs/img/20261127-100000-good.png'
  const withShot = (line) => `# Faster saves\n- A draft opens sooner.\n\n## Technical details\n\nScreenshot: ${line}\n`
  const shotText = (line) => ({ [entry]: withShot(line) })
  const readFor = (line) => (path) => shotText(line)[path] ?? null
  const added = `A\t${entry}\n`
  const visible = `A\tsrc/App.tsx\n${added}`

  it('asks for a screenshot when a visible change adds an entry without one', () => {
    const findings = checkScreenshots(visible, () => '# Faster saves\n- A draft opens sooner.\n', () => 1000)
    expect(findings).toEqual([`${entry}: a visible change needs a "Screenshot:" line: ${link}, "Screens: /<route>" for a page, or "Screenshot: not needed, <reason>"`])
  })

  it('passes a visible change whose entry links img/<name>.png, plain or as a markdown image', () => {
    expect(checkScreenshots(`M\tserver/mcp/ui/thread.js\n${added}`, readFor(link), (p) => (p === png ? 150 * 1024 : null))).toEqual([])
    expect(checkScreenshots(visible, readFor(`![shot](${link})`), () => 1000)).toEqual([])
  })

  it('rejects any other link: the full repo path, a URL, a ../ path, a wrong name, or a stray parenthesis', () => {
    for (const bad of [png, `https://x.test/${link}`, `../../x/${png}`, 'img/20261127-100000-goo.png', `${link})`]) {
      expect(checkScreenshots(visible, readFor(bad), () => 1000)).toEqual([`${entry}: the Screenshot line must link ${link}`])
    }
  })

  it('fails a linked PNG that is missing; passes exactly 200,000 bytes and fails one byte more (the notice limit)', () => {
    expect(checkScreenshots(visible, readFor(link), () => null)).toEqual([`${png}: the screenshot is missing`])
    expect(checkScreenshots(visible, readFor(link), () => 200000)).toEqual([])
    expect(checkScreenshots(visible, readFor(link), () => 200001)).toEqual([`${png}: the screenshot is 200001 bytes, over 200,000 bytes`])
  })

  it('asks for the line when only MCP tool text changes (#622)', () => {
    const mcp = `M\tserver/mcp/tools.js\n${added}`
    expect(checkScreenshots(mcp, () => '# Faster saves\n- A draft opens sooner.\n', () => 1000)).toEqual([
      `${entry}: a visible change needs a "Screenshot:" line: ${link}, "Screens: /<route>" for a page, or "Screenshot: not needed, <reason>"`
    ])
  })

  it('passes MCP tool text with a not-needed line, and ignores nested non-tool files', () => {
    expect(checkScreenshots(`M\tserver/mcp/tools.js\n${added}`, readFor('not needed, tool text only'), () => 1000)).toEqual([])
    expect(checkScreenshots(`M\tserver/mcp/data/x.json\n${added}`, () => '# x\n', () => 1000)).toEqual([])
  })

  it('skips the one older entry that lacks the line (#621)', () => {
    const old = 'docs/changelogs/20261127-200000-image-tool-wording.md'
    expect(checkScreenshots(`M\tserver/mcp/tools.js\nA\t${old}\n`, () => '# Image tool wording\n- Clearer text.\n', () => 1000)).toEqual([])
  })

  it('passes a visible change whose entry says the screenshot is not needed, with a reason', () => {
    expect(checkScreenshots(visible, readFor('not needed, no visible change'), () => null)).toEqual([])
  })

  it('fails "not needed" with no reason, with a pinned message', () => {
    expect(checkScreenshots(visible, readFor('not needed'), () => null)).toEqual([`${entry}: "Screenshot: not needed" needs a reason after the comma`])
  })

  it('passes a backend-only change without a screenshot', () => {
    expect(checkScreenshots(`M\tserver/api/x.js\n${added}`, () => '# Faster saves\n', () => null)).toEqual([])
  })

  it('gives no screenshot check to an existing entry that changes (M)', () => {
    expect(checkScreenshots(`${visible.replace(added, '')}M\t${entry}\n`, () => '# Faster saves\n', () => null)).toEqual([])
  })

  it('skips the README', () => {
    expect(checkScreenshots(`${visible}A\tdocs/changelogs/README.md\n`, readFor(link), () => 1000)).toEqual([])
    expect(checkScreenshots('A\tsrc/App.tsx\nA\tdocs/changelogs/README.md\n', () => '', () => null)).toEqual([])
  })

  it('counts a rename into src/ as a visible change', () => {
    expect(checkScreenshots(`R100\told/app.js\tsrc/app.js\n${added}`, () => '# Faster saves\n', () => null)).toEqual([
      `${entry}: a visible change needs a "Screenshot:" line: ${link}, "Screens: /<route>" for a page, or "Screenshot: not needed, <reason>"`
    ])
  })
})

describe('checkScreenshots for pages and server text (#805)', () => {
  const entry = 'docs/changelogs/20261204-120000-privacy.md'
  const link = 'img/20261204-120000-privacy.png'
  const added = `A\t${entry}\n`
  const readFor = (line) => (path) => (path === entry ? `# Privacy page\n- A new privacy page.\n\n## Technical details\n\n${line}\n` : null)
  const none = () => null
  const need = `${entry}: a visible change needs a "Screenshot:" line: ${link}, "Screens: /<route>" for a page, or "Screenshot: not needed, <reason>"`

  it('refuses "not needed" when a change touches a page in src/pages/, src/components/ or server/mcp/ui/', () => {
    for (const page of ['src/pages/Privacy.jsx', 'src/components/Chip.jsx', 'server/mcp/ui/thread.js']) {
      expect(checkScreenshots(`M\t${page}\n${added}`, readFor('Screenshot: not needed, no visible change'), none)).toEqual([
        `${entry}: "Screenshot: not needed" is refused when a page changes: name the page with "Screens: /<route>"`
      ])
    }
  })

  it('keeps "not needed, <reason>" for other visible files: src/ outside the pages, MCP tool text and server/tokens.js', () => {
    for (const file of ['src/lib/format.js', 'server/mcp/tools.js', 'server/tokens.js']) {
      expect(checkScreenshots(`M\t${file}\n${added}`, readFor('Screenshot: not needed, error text only'), none)).toEqual([])
    }
  })

  it('accepts a page entry that names its route, and refuses a route that is not a path', () => {
    expect(checkScreenshots(`M\tsrc/pages/Privacy.jsx\n${added}`, readFor('Screens: /settings/privacy'), none)).toEqual([])
    expect(checkScreenshots(`M\tsrc/pages/Privacy.jsx\n${added}`, readFor('Screens: settings/privacy'), none)).toEqual([
      `${entry}: the "Screens:" line names a page by its path, such as /settings/privacy`
    ])
  })

  it('asks for a picture line when a change touches server/tokens.js, a server message a person reads', () => {
    expect(checkScreenshots(`M\tserver/tokens.js\n${added}`, () => '# Token limit\n- A clearer limit message.\n', none)).toEqual([need])
  })

  it('does not count a server file outside the visible list, so a Screens line there is not needed', () => {
    expect(checkScreenshots(`M\tserver/api/x.js\n${added}`, readFor('Screens: /settings/privacy'), none)).toEqual([])
  })

  it('refuses "not needed" when a change touches server/share/, the public share page', () => {
    expect(checkScreenshots(`M\tserver/share/render.js\n${added}`, readFor('Screenshot: not needed, HTML only'), none)).toEqual([
      `${entry}: "Screenshot: not needed" is refused when a page changes: name the page with "Screens: /<route>"`
    ])
  })

  it('refuses "not needed" when a change touches src/ui/, which changes every page', () => {
    expect(checkScreenshots(`M\tsrc/ui/Button.jsx\n${added}`, readFor('Screenshot: not needed, style only'), none)).toEqual([
      `${entry}: "Screenshot: not needed" is refused when a page changes: name the page with "Screens: /<route>"`
    ])
  })

  it('refuses "not needed" when a change touches src/styles/, which changes every page', () => {
    expect(checkScreenshots(`M\tsrc/styles/tokens.css\n${added}`, readFor('Screenshot: not needed, colour only'), none)).toEqual([
      `${entry}: "Screenshot: not needed" is refused when a page changes: name the page with "Screens: /<route>"`
    ])
  })

  it('asks for a picture line when a change touches server/remote-image.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/remote-image.js\n${added}`, () => '# Image limit\n- A clearer image message.\n', none)).toEqual([need])
  })

  it('asks for a picture line when a change touches server/suspension.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/suspension.js\n${added}`, () => '# Suspension\n- A clearer suspension message.\n', none)).toEqual([need])
  })

  it('asks for a picture line when a change touches a file under server/routes/, a server text file', () => {
    expect(checkScreenshots(`M\tserver/routes/drafts.js\n${added}`, () => '# Draft error\n- A clearer draft message.\n', none)).toEqual([need])
  })

  it('keeps "not needed, <reason>" for a server text file, which is not a page', () => {
    for (const file of ['server/remote-image.js', 'server/suspension.js', 'server/routes/drafts.js']) {
      expect(checkScreenshots(`M\t${file}\n${added}`, readFor('Screenshot: not needed, error text only'), none)).toEqual([])
    }
  })

  it('refuses "not needed" for server/oauth/consent.js, the consent page a person opens', () => {
    expect(checkScreenshots(`M\tserver/oauth/consent.js\n${added}`, readFor('Screenshot: not needed, server HTML only'), none)).toEqual([
      `${entry}: "Screenshot: not needed" is refused when a page changes: name the page with "Screens: /<route>"`
    ])
  })

  it('asks for a picture line when a change touches server/image-safety.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/image-safety.js\n${added}`, () => '# Image blocked\n- A clearer message.\n', none)).toEqual([need])
    expect(checkScreenshots(`M\tserver/image-safety.js\n${added}`, readFor('Screenshot: not needed, error text only'), none)).toEqual([])
  })

  it('asks for a picture line when a change touches server/locked-drafts.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/locked-drafts.js\n${added}`, () => '# Draft locked\n- A clearer message.\n', none)).toEqual([need])
    expect(checkScreenshots(`M\tserver/locked-drafts.js\n${added}`, readFor('Screenshot: not needed, error text only'), none)).toEqual([])
  })

  it('asks for a picture line when a change touches server/data-keys.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/data-keys.js\n${added}`, () => '# Key missing\n- A clearer message.\n', none)).toEqual([need])
    expect(checkScreenshots(`M\tserver/data-keys.js\n${added}`, readFor('Screenshot: not needed, error text only'), none)).toEqual([])
  })

  it('refuses a Screens route that is not a plain path: a protocol-relative //host, a ../ segment, a dot or upper case', () => {
    const screens = (route) => checkScreenshots(`M\tsrc/pages/Privacy.jsx\n${added}`, readFor(`Screens: ${route}`), none)
    const refused = [`${entry}: the "Screens:" line names a page by its path, such as /settings/privacy`]
    expect(screens('//evil.com')).toEqual(refused)
    expect(screens('/../x')).toEqual(refused)
    expect(screens('/settings/Privacy')).toEqual(refused)
    expect(screens('/a.b')).toEqual(refused)
    expect(screens('/settings/privacy')).toEqual([])
    expect(screens('/admin/users-2')).toEqual([])
  })

  it('asks for a picture line when a change touches server/session.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/session.js\n${added}`, () => '# Signed out\n- A clearer message.\n', none)).toEqual([need])
  })

  it('asks for a picture line when a change touches server/sealed-writes.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/sealed-writes.js\n${added}`, () => '# Save failed\n- A clearer message.\n', none)).toEqual([need])
  })

  it('asks for a picture line when a change touches server/http.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/http.js\n${added}`, () => '# Request error\n- A clearer message.\n', none)).toEqual([need])
  })

  it('asks for a picture line when a change touches server/view-as-redact.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/view-as-redact.js\n${added}`, () => '# Redacted view\n- A clearer message.\n', none)).toEqual([need])
  })

  it('asks for a picture line when a change touches server/data-crypto.js, a server text file', () => {
    expect(checkScreenshots(`M\tserver/data-crypto.js\n${added}`, () => '# Cannot open\n- A clearer message.\n', none)).toEqual([need])
  })

  it('asks for a picture line when a change touches a file under server/admin/, a server text folder', () => {
    expect(checkScreenshots(`M\tserver/admin/users.js\n${added}`, () => '# Admin error\n- A clearer message.\n', none)).toEqual([need])
    expect(checkScreenshots(`M\tserver/admin/users.js\n${added}`, readFor('Screenshot: not needed, error text only'), none)).toEqual([])
  })

  it('asks for a picture line when a change touches server/mcp/render/, tool text AI clients see (#805 task 2)', () => {
    expect(checkScreenshots(`M\tserver/mcp/render/markdown.js\n${added}`, () => '# Markdown\n- A clearer tool text.\n', none)).toEqual([need])
    expect(checkScreenshots(`M\tserver/mcp/render/markdown.js\n${added}`, readFor('Screenshot: not needed, tool text only'), none)).toEqual([])
  })

  it('accepts a page entry that says signed out, for a login page (#814 review)', () => {
    expect(checkScreenshots(`M\tsrc/pages/LoginPage.jsx\n${added}`, readFor('Screens: / signed out'), none)).toEqual([])
  })
})

describe('changedBatches and checkChanges with a moved entry', () => {
  it('reports an entry moved out of docs/changelogs as a deletion, because the diff has no renames', () => {
    const findings = checkChanges('D\tdocs/changelogs/20260504-074500-moved.md\nA\tother/20260504-074500-moved.md\n', () => '')
    expect(findings).toEqual(['docs/changelogs/20260504-074500-moved.md: an existing entry may not change or be deleted (git status D)'])
  })
})
