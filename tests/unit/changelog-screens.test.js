// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { changedPixels, pictureProblem, PICTURE_MAX, samePicture, screenPlan } from '../../scripts/changelog-screens.mjs'
import { safePictureName } from '../../scripts/changelog-pictures.mjs'
import { findScreenshot } from '../../scripts/deploy-message.mjs'
import { fixTimes, parseArgs } from '../../scripts/ui-shot.mjs'
import { parseScreens, SCREENS_ROUTE } from '../../scripts/screens-route.mjs'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const entry = (name, screens) => `# Privacy page\n- A new privacy page.\n\n## Technical details\n\nScreens: ${screens}\n`

describe('screenPlan (#805 task 2): the pages an added entry names', () => {
  const texts = {
    'docs/changelogs/20261204-100000-privacy.md': entry('privacy', '/settings/privacy'),
    'docs/changelogs/20261204-100001-bad.md': entry('bad', '//evil.com'),
    'docs/changelogs/20261204-100002-admin.md': entry('admin', '/admin/users-2'),
    'docs/changelogs/20261204-100003-plain.md': '# Faster saves\n- A draft opens sooner.\n',
    'docs/changelogs/README.md': entry('readme', '/'),
  }
  const readText = (path) => texts[path] ?? ''

  it('lists each added entry with a valid route, in diff order', () => {
    const nameStatus = [
      'A\tdocs/changelogs/20261204-100000-privacy.md',
      'A\tdocs/changelogs/20261204-100001-bad.md',
      'A\tdocs/changelogs/20261204-100002-admin.md',
      'A\tdocs/changelogs/20261204-100003-plain.md',
      'A\tdocs/changelogs/README.md',
      'A\tsrc/pages/Privacy.jsx',
    ].join('\n')
    expect(screenPlan(nameStatus, readText)).toEqual([
      { name: '20261204-100000-privacy', route: '/settings/privacy', user: 'admin' },
      { name: '20261204-100002-admin', route: '/admin/users-2', user: 'admin' },
    ])
  })

  it('plans a signed-out picture for a Screens line that says so', () => {
    const signedOut = { 'docs/changelogs/20261204-100004-login.md': entry('login', '/ signed out') }
    expect(screenPlan('A\tdocs/changelogs/20261204-100004-login.md\n', (p) => signedOut[p] ?? '')).toEqual([
      { name: '20261204-100004-login', route: '/', user: 'out' },
    ])
  })

  it('leaves out an existing entry, a deleted one and a modified one', () => {
    expect(screenPlan('M\tdocs/changelogs/20261204-100000-privacy.md\nD\tdocs/changelogs/20261204-100002-admin.md\n', readText)).toEqual([])
  })
})

describe('the Screens route pattern (#805), shared by the check, the picture job and the notice', () => {
  it('accepts one plain path and refuses protocol-relative, dot, upper case and empty routes', () => {
    expect(SCREENS_ROUTE.test('/settings/privacy')).toBe(true)
    expect(SCREENS_ROUTE.test('/')).toBe(true)
    for (const bad of ['//evil.com', '/../x', '/a.b', '/Settings', '', 'settings/privacy', '/a b', '/settings//privacy']) {
      expect(SCREENS_ROUTE.test(bad)).toBe(false)
    }
  })
})

describe('parseScreens (#805, #814 review): a route, and an optional signed-out form', () => {
  it('reads a route as the admin, and " signed out" as a signed-out picture', () => {
    expect(parseScreens('/settings/privacy')).toEqual({ route: '/settings/privacy', user: 'admin' })
    expect(parseScreens('/ signed out')).toEqual({ route: '/', user: 'out' })
  })

  it('reads " mark mode" on the sample draft only', () => {
    expect(parseScreens('/draft/sample')).toEqual({ route: '/draft/sample', user: 'admin' })
    expect(parseScreens('/draft/sample mark mode')).toEqual({ route: '/draft/sample', user: 'admin', mark: true })
    expect(parseScreens('/ mark mode')).toBeNull()
  })

  it('reads the buttons to tap and "nothing to see"', () => {
    expect(parseScreens('/draft/sample mark mode > 2 marks > History')).toEqual({ route: '/draft/sample', user: 'admin', mark: true, taps: ['2 marks', 'History'] })
    expect(parseScreens('/settings/apps > Add an app, nothing to see')).toEqual({ route: '/settings/apps', user: 'admin', taps: ['Add an app'], same: true })
    expect(parseScreens('/, nothing to see')).toEqual({ route: '/', user: 'admin', same: true })
    for (const bad of ['/ >', '/ > ', '/ > a, b', '/ nothing to see']) expect(parseScreens(bad)).toBeNull()
  })

  it('refuses a bad route, extra words and a protocol-relative route with the suffix', () => {
    for (const bad of ['//evil.com signed out', '/a b', '/x signed out extra', '/x signed', '']) {
      expect(parseScreens(bad)).toBeNull()
    }
  })
})

describe('a picture that does not show the change is not sent', () => {
  // A small grey picture as the browser hands it over: `rows` are strings of 0 (black) to 9 (white).
  const pixels = (rows) => ({ width: rows[0].length, height: rows.length, data: Uint8ClampedArray.from(rows.flatMap((row) => [...row].flatMap((v) => [v * 28, v * 28, v * 28, 255]))) })

  it('compares the picture with the one taken without the pull request', async () => {
    const browser = (count) => ({ newPage: async () => ({ evaluate: async () => count, close: async () => {} }) })
    const shot = (bytes, text = '2 marks') => ({ bytes: Buffer.from(bytes), text })
    expect(await samePicture(shot('a'), shot('a'))).toBe(true)
    expect(await samePicture(null, shot('b'))).toBe(false)
    expect(await samePicture(shot('a'), shot('b'), browser(29))).toBe(true)
    expect(await samePicture(shot('a'), shot('b'), browser(30))).toBe(false)
    expect(await samePicture(shot('a'), shot('b', '3 marks'), browser(0))).toBe(false)
  })

  it('counts new marks on the page, and not text drawn a part of a pixel to the side', () => {
    const line = pixels(['99999', '99099', '99099', '99999'])
    expect(changedPixels(line, pixels(['99999', '99279', '99279', '99999']))).toBe(0)
    expect(changedPixels(pixels(['99999', '99999', '99999', '99999']), line)).toBe(2)
    expect(changedPixels(pixels(['99', '99']), pixels(['88', '88']))).toBe(4)
    expect(changedPixels(line, pixels(['99999']))).toBe(Infinity)
  })

  it('takes the pictures without the change first, and a failure there never fails the job', () => {
    const tests = read('.github/workflows/tests.yml')
    const block = tests.slice(tests.indexOf('\n  changelog-screens:'), tests.indexOf('\n  screens:'))
    const before = block.indexOf('--out "$RUNNER_TEMP/pictures-before"')
    expect(before).toBeGreaterThan(-1)
    expect(block).toContain('git rev-parse HEAD^1')
    expect(block).not.toContain('pull_request.base.sha')
    expect(before).toBeLessThan(block.indexOf('--before "$RUNNER_TEMP/pictures-before"'))
    expect(block.slice(block.indexOf('- name: Take the pictures without the change'), before)).toMatch(/continue-on-error: true/)
  })

  it('shows the times of the last hour the same in both pictures, and leaves other times', () => {
    const now = Date.parse('2026-12-30T20:45:00.000Z')
    expect(fixTimes('{"updated_at":"2026-12-30T20:44:59.123Z","expires_at":"2027-01-30T20:44:59Z","old":"2026-12-01T10:00:00Z"}', now))
      .toBe('{"updated_at":"2026-12-30T00:00:00.000Z","expires_at":"2027-01-30T20:44:59Z","old":"2026-12-01T10:00:00Z"}')
  })

  it('reads --storage as key=value', () => {
    expect(parseArgs(['--routes', '/', '--storage', 'a=b=c']).storage).toEqual(['a', 'b=c'])
    expect(() => parseArgs(['--routes', '/', '--storage', 'a'])).toThrow('key=value')
  })
})

describe('pictureProblem (#805 task 2): the picture limit is the same as the notice', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
  it('passes a PNG of exactly 200,000 bytes and refuses one byte more', () => {
    expect(pictureProblem(PICTURE_MAX, png)).toBe('')
    expect(pictureProblem(PICTURE_MAX + 1, png)).toBe(`the picture is ${PICTURE_MAX + 1} bytes, over 200,000 bytes`)
  })

  it('is the owner-updates notice limit, pictureBytes 200000, so a picture the check passes is one the notice sends', () => {
    expect(PICTURE_MAX).toBe(200000)
  })

  it('refuses a file that is not a PNG', () => {
    expect(pictureProblem(1000, Buffer.from('<html'))).toBe('the picture is not a PNG')
  })
})

describe('safePictureName (#805 task 2): only an entry name and .png are taken from the artifact', () => {
  it('accepts an entry name', () => {
    expect(safePictureName('20261204-100000-privacy.png')).toBe(true)
  })

  it('refuses a folder, a dot file, another extension and a name with a space', () => {
    for (const bad of ['../x.png', 'a/b.png', '.hidden.png', 'x.jpg', 'x y.png', 'x.png.exe']) {
      expect(safePictureName(bad)).toBe(false)
    }
  })
})

describe('findScreenshot takes a Screens entry too (#805 task 2)', () => {
  const SHA = 'a'.repeat(40)
  const name = '20261204-100000-privacy'
  const fakeGit = (path, text) => (args) => {
    if (args[0] === 'diff') return `A\t${path}\n`
    return text
  }

  it('returns the entry picture path for a valid Screens route', () => {
    expect(findScreenshot(SHA, { git: fakeGit(`docs/changelogs/${name}.md`, entry('privacy', '/settings/privacy')) })).toBe(`docs/changelogs/img/${name}.png`)
  })

  it('returns nothing for an invalid route, and for a Screens entry that also says not needed', () => {
    expect(findScreenshot(SHA, { git: fakeGit(`docs/changelogs/${name}.md`, entry('bad', '//evil.com')) })).toBe('')
    expect(findScreenshot(SHA, { git: fakeGit(`docs/changelogs/${name}.md`, `${entry('x', '/settings/privacy')}Screenshot: not needed, CI only\n`) })).toBe('')
  })
})

describe('the picture job and the notice are wired without a secret and off the gates (#805 task 2)', () => {
  const tests = read('.github/workflows/tests.yml')
  const notice = read('.github/workflows/deploy-notice.yml')

  it('runs the picture job on pull requests only, and no gate needs it', () => {
    const start = tests.indexOf('\n  changelog-screens:')
    expect(start).toBeGreaterThan(-1)
    const block = tests.slice(start)
    expect(block).toMatch(/if: github\.event_name == 'pull_request'/)
    expect(tests.match(/needs: \[[^\]]*changelog-screens/g)).toBeNull()
    expect(tests).not.toMatch(/needs: changelog-screens/)
  })

  it("gives the picture job a read-only token: it runs the pull request's own code", () => {
    const block = tests.slice(tests.indexOf('\n  changelog-screens:'), tests.indexOf('\n  screens:'))
    expect(block).toMatch(/^ {4}permissions:\n {6}contents: read$/m)
    expect(block).not.toMatch(/write|pull-requests|id-token/)
  })

  it('starts the servers of both picture jobs with the non-secret X placeholders (#847)', () => {
    for (const [from, to] of [['\n  changelog-screens:', '\n  screens:'], ['\n  screens:', undefined]]) {
      const block = tests.slice(tests.indexOf(from), to ? tests.indexOf(to) : undefined)
      expect(block).toMatch(/X_CLIENT_ID: ci-placeholder/)
      expect(block).toMatch(/X_CLIENT_SECRET: ci-placeholder/)
    }
  })

  it('never reads a secret in the picture job', () => {
    const block = tests.slice(tests.indexOf('\n  changelog-screens:'), tests.indexOf('\n  screens:'))
    expect(block).not.toMatch(/secrets\./)
  })

  it('downloads the pictures before the live notice, in the run on main that sends it', () => {
    // The smoke run holds no secret; deploy-notice.yml on main downloads the pictures and sends (the vault move).
    const fetchAt = notice.indexOf('run: node scripts/changelog-pictures.mjs')
    const liveAt = notice.indexOf('name: "Telegram: production is live and tested"')
    expect(fetchAt).toBeGreaterThan(-1)
    expect(fetchAt).toBeLessThan(liveAt)
    expect(notice.slice(notice.lastIndexOf('- name:', fetchAt), fetchAt)).toMatch(/if: steps\.run\.outputs\.outcome == 'live'/)
    expect(notice).toMatch(/^ {6}actions: read$/m)
    expect(notice).toMatch(/^ {6}pull-requests: read$/m)
  })
})

describe('fetchPictures (#805 task 2): the notice takes only new, safe pictures from the pull request run', async () => {
  const { fetchPictures: fetchPicturesFor } = await import('../../scripts/changelog-pictures.mjs')
  // The entry of the commit names a picture unless a test says otherwise (#885).
  const fetchPictures = (opts) => fetchPicturesFor({ picture: () => 'docs/changelogs/img/entry.png', ...opts })
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const SHA = 'b'.repeat(40)
  const HEAD = 'c'.repeat(40)
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), 'fetch-pictures-test-'))
    const img = join(root, 'img')
    mkdirSync(img)
    return { root, img, cleanup: () => rmSync(root, { recursive: true, force: true }) }
  }
  // A fake `gh`: the pull request for the commit, the Tests run of its head, and the artifact files it "downloads".
  const fakeGh = ({ pulls = [{ head: { sha: HEAD } }], runs = [{ id: 7, name: 'Tests', status: 'completed', conclusion: 'success' }], files = {} } = {}) =>
    (args) => {
      if (args[0] === 'run') {
        const dir = args[args.indexOf('--dir') + 1]
        for (const [rel, body] of Object.entries(files)) {
          mkdirSync(join(dir, rel.split('/').slice(0, -1).join('/')), { recursive: true })
          writeFileSync(join(dir, rel), body)
        }
        return ''
      }
      if (args[1].includes('/commits/')) return JSON.stringify(pulls)
      return JSON.stringify({ workflow_runs: runs })
    }

  it('reports no picture when the commit has no pull request', () => {
    const { img, cleanup, root } = setup()
    try {
      expect(fetchPictures({ repo: 'o/r', sha: SHA, dir: root, img, gh: fakeGh({ pulls: [] }) })).toEqual({ picked: 0, why: 'the commit has no pull request' })
    } finally {
      cleanup()
    }
  })

  it('makes no GitHub call when no entry of the commit names a picture (#885)', () => {
    const { img, cleanup, root } = setup()
    try {
      const gh = () => { throw new Error('gh must not run') }
      expect(fetchPicturesFor({ repo: 'o/r', sha: SHA, dir: root, img, gh, picture: () => '' })).toEqual({ picked: 0, why: 'no changelog entry of the commit names a picture' })
    } finally {
      cleanup()
    }
  })

  it('reports no picture when the pull request head has no completed Tests run', () => {
    const { img, cleanup, root } = setup()
    try {
      expect(fetchPictures({ repo: 'o/r', sha: SHA, dir: root, img, gh: fakeGh({ runs: [{ id: 7, name: 'Tests', status: 'in_progress' }] }) }).picked).toBe(0)
    } finally {
      cleanup()
    }
  })

  it('copies a new picture, nests and all, but never overwrites one and never takes an unsafe name', () => {
    const { img, cleanup, root } = setup()
    try {
      writeFileSync(join(img, 'entry-1.png'), 'old')
      const files = { 'entry-1.png': 'new', 'changelog-screens/entry-2.png': 'two', 'notes.txt': 'no', 'bad name.png': 'no' }
      const result = fetchPictures({ repo: 'o/r', sha: SHA, dir: root, img, gh: fakeGh({ files }) })
      expect(result).toEqual({ picked: 1, why: 'from run 7' })
      expect(readFileSync(join(img, 'entry-1.png'), 'utf8')).toBe('old')
      expect(existsSync(join(img, 'entry-2.png'))).toBe(true)
      expect(existsSync(join(img, 'notes.txt'))).toBe(false)
      expect(existsSync(join(img, 'bad name.png'))).toBe(false)
    } finally {
      cleanup()
    }
  })
})
