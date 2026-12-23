// @vitest-environment node
// Production messages (issue #692, #628): what shipped, from git. A fake git function, no network, no Telegram.
// The moved tests keep their assertions; the message checks read the fields of the owner-updates message.json.
import { describe, it, expect, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deployedChanges, alsoLine, deployMessage, findScreenshot, RANGE_MAX } from '../../scripts/deploy-message.mjs'

const id = (n) => String(n).padStart(40, 'a')
const PR = (n) => `https://github.com/Shaked/x-thread-draft-tool/pull/${n}`
const REPO = 'Shaked/x-thread-draft-tool'
const CFG = { repo: REPO, siteUrl: 'https://x-thread-draft-tool.vercel.app' }
const entry = ({ title = 'Share links open faster', bullet = 'Opening a share link no longer waits for the images.', link = PR(5) } = {}) =>
  `# ${title}\n\n- ${bullet}\n- A second bullet that is never used.\n\nArea: Sharing\nLink: ${link}\nScreenshot: not needed, no UI change\n`

// commits: sha -> { parents, files (changed vs first parent), added (changelog text or ''), subject, body }
function fakeGit(commits) {
  const calls = []
  const fn = (args) => {
    calls.push(args)
    const rest = args.filter((a) => a !== '--end-of-options')
    const get = (sha) => {
      const c = commits[sha]
      if (!c) throw new Error('unknown commit')
      return c
    }
    if (rest[0] === 'rev-list') {
      if (!rest.includes('--first-parent')) throw new Error('rev-list must walk first-parent')
      const out = []
      let cur = rest.at(-1)
      while (cur && commits[cur] && out.length < Number(rest[rest.indexOf('-n') + 1])) {
        out.push([cur, ...commits[cur].parents].join(' '))
        cur = commits[cur].parents[0]
      }
      return out.join('\n')
    }
    if (rest[0] === 'diff' && rest.includes('--name-status')) {
      const sha = rest[rest.indexOf('--') - 1]
      const c = get(sha)
      return c.added ? 'A\tdocs/changelogs/20261202-100000-x.md\n' : ''
    }
    if (rest[0] === 'diff' && rest.includes('--name-only')) return get(rest.at(-1)).files.join('\n')
    if (rest[0] === 'show') return get(rest[1].split(':')[0]).added
    if (rest[0] === 'log' && rest.includes('--format=%P')) return get(rest.at(-1)).parents.join(' ')
    if (rest[0] === 'log') return rest.includes('--format=%s') ? get(rest.at(-1)).subject : get(rest.at(-1)).body
    throw new Error(`unexpected git call: ${rest.join(' ')}`)
  }
  fn.calls = calls
  return fn
}

const merge = (n, parent, extra = {}) => ({
  parents: [parent, id(900 + n)],
  files: ['src/app.js'],
  added: '',
  subject: `Merge pull request #${n} from Shaked/claude/branch-${n}`,
  body: `PR title ${n}\n\nMore text`,
  ...extra,
})
const ROOT = { parents: [], files: ['src/app.js'], added: '', subject: 'root', body: '' }

describe('deployedChanges', () => {
  it('a merge that adds a changelog entry: title, first bullet and PR link come from the entry', () => {
    const git = fakeGit({ [id(2)]: merge(5, id(1), { added: entry() }), [id(1)]: { ...ROOT, files: ['src/x.js'] } })
    expect(deployedChanges(id(2), { git })).toEqual({
      title: 'Share links open faster',
      line: 'Opening a share link no longer waits for the images.',
      prUrl: PR(5),
      pr: '5',
      also: [],
      more: 0,
    })
  })

  it('a merge with no entry falls back to the first line of the merge body, then to the subject', () => {
    const git = fakeGit({ [id(2)]: merge(7, id(1)), [id(1)]: ROOT })
    const got = deployedChanges(id(2), { git })
    expect(got).toMatchObject({ title: 'PR title 7', line: '', prUrl: '', pr: '7' })
    const bare = fakeGit({ [id(2)]: merge(8, id(1), { body: '' }), [id(1)]: ROOT })
    expect(deployedChanges(id(2), { git: bare }).title).toBe('Merge pull request #8 from Shaked/claude/branch-8')
  })

  it('a plain commit whose body holds only trailers gives its subject, not a trailer', () => {
    const body = 'Claude-Session: https://claude.ai/code/session_x\nCo-Authored-By: Someone <a@b.c>'
    const git = fakeGit({ [id(2)]: { parents: [id(1)], files: ['src/a.js'], added: '', subject: 'Fix the thing', body }, [id(1)]: ROOT })
    expect(deployedChanges(id(2), { git }).title).toBe('Fix the thing')
  })

  it('a plain commit (no merge, no entry) gives its subject', () => {
    const git = fakeGit({ [id(2)]: { parents: [id(1)], files: ['src/a.js'], added: '', subject: 'Fix the thing', body: '' }, [id(1)]: ROOT })
    expect(deployedChanges(id(2), { git })).toMatchObject({ title: 'Fix the thing', line: '', pr: '' })
  })

  it('two merges in the range: the earlier docs-only merge is listed; a direct docs push is ignored; a deployed merge stops the walk', () => {
    const git = fakeGit({
      [id(5)]: merge(50, id(4), { added: entry({ title: 'Newest change', link: PR(50) }) }),
      [id(4)]: { parents: [id(3)], files: ['docs/notes.md'], added: '', subject: 'docs push', body: '' },
      [id(3)]: merge(30, id(2), { files: ['docs/a.md', '.github/workflows/x.yml'], added: entry({ title: 'Docs only merge', link: PR(30) }) }),
      [id(2)]: merge(20, id(1), { added: entry({ title: 'Already deployed', link: PR(20) }) }),
      [id(1)]: merge(10, id(0), { files: ['docs/old.md'] }),
      [id(0)]: ROOT,
    })
    const got = deployedChanges(id(5), { git })
    expect(got.also).toEqual([{ title: 'Docs only merge', pr: '30' }])
    expect(got.more).toBe(0)
  })

  it('lists at most 2 extra titles, then counts the rest', () => {
    const commits = { [id(9)]: merge(90, id(8), { added: entry({ title: 'Top', link: PR(90) }) }), [id(0)]: { ...ROOT, files: ['src/z.js'] } }
    for (let n = 8; n >= 1; n--) commits[id(n)] = merge(n, id(n - 1), { files: ['docs/a.md'], added: entry({ title: `Docs ${n}`, link: PR(n) }) })
    const got = deployedChanges(id(9), { git: fakeGit(commits) })
    expect(got.also.map((a) => a.title)).toEqual(['Docs 8', 'Docs 7'])
    expect(got.more).toBe(6)
    expect(alsoLine(got.also, got.more)).toBe('Also in this deploy: Docs 8 (PR 8), Docs 7 (PR 7) and 6 more')
  })

  it('walks at most 20 commits', () => {
    expect(RANGE_MAX).toBe(20)
    const commits = { [id(40)]: merge(400, id(39), { added: entry({ link: PR(400) }) }) }
    for (let n = 39; n >= 0; n--) commits[id(n)] = merge(n, id(n - 1), { files: ['docs/a.md'] })
    const got = deployedChanges(id(40), { git: fakeGit(commits) })
    expect(got.also.length + got.more).toBe(19)
  })

  it('a bad id gives null and calls no git; a missing commit gives null; a link that is not https is dropped', () => {
    const git = fakeGit({})
    expect(deployedChanges('../../x', { git })).toBeNull()
    expect(git.calls).toHaveLength(0)
    expect(deployedChanges(id(2), { git })).toBeNull()
    const http = fakeGit({ [id(2)]: merge(5, id(1), { added: entry({ link: 'http://example.com/pull/5' }) }), [id(1)]: ROOT })
    expect(deployedChanges(id(2), { git: http })).toMatchObject({ prUrl: '', pr: '5' })
  })

  it('a bullet of 400 characters is cut to 200', () => {
    const git = fakeGit({ [id(2)]: merge(5, id(1), { added: entry({ bullet: 'x'.repeat(400) }) }), [id(1)]: ROOT })
    expect(Array.from(deployedChanges(id(2), { git }).line)).toHaveLength(200)
  })
})

describe('the production messages (message.json fields)', () => {
  const SHA = id(2)

  it('live: the title comes from the entry, the first bullet is the first fact, and the PR link comes first', () => {
    const git = fakeGit({
      [id(2)]: merge(5, id(1), { added: entry() }),
      [id(1)]: merge(4, id(0), { files: ['docs/a.md'], added: entry({ title: 'Earlier docs merge', link: PR(4) }) }),
      [id(0)]: { ...ROOT, files: ['src/z.js'] },
    })
    const { message, item } = deployMessage('live', { sha: SHA, runUrl: `https://github.com/${REPO}/actions/runs/1` }, CFG, { git })
    expect(message.kind).toBe('deploy')
    expect(message.headline).toEqual({ text: 'Production is live', url: CFG.siteUrl })
    expect(message.title).toBe('Share links open faster')
    expect(message.facts).toEqual(['Opening a share link no longer waits for the images.', 'Also in this deploy: Earlier docs merge (PR 4)'])
    expect(message.links[0]).toEqual({ label: 'Pull request', url: PR(5) })
    expect(message.links.map((l) => l.label)).toEqual(['Pull request', 'Commit', 'Run'])
    expect(message.links[1].url).toBe(`https://github.com/${REPO}/commit/${SHA}`)
    expect(message.checks).toEqual([{ name: 'Smoke test on production', ok: true }])
    expect(message).not.toHaveProperty('picture')
    expect(item).toBe('5')
  })

  it('failed: an incident with the entry title, the run as the headline, and the production and commit links', () => {
    const git = fakeGit({ [id(2)]: merge(5, id(1), { added: entry() }), [id(1)]: ROOT })
    const { message } = deployMessage('failed', { sha: SHA, runUrl: `https://github.com/${REPO}/actions/runs/9` }, CFG, { git })
    expect(message.kind).toBe('incident')
    expect(message.title).toBe('Share links open faster')
    expect(message.headline.url).toBe(`https://github.com/${REPO}/actions/runs/9`)
    expect(message.links.map((l) => l.label)).toEqual(['Open production', 'Commit'])
  })

  it('a PR number without a link gets the repository pull request address', () => {
    const git = fakeGit({ [id(2)]: merge(7, id(1)), [id(1)]: ROOT })
    const { message, item } = deployMessage('live', { sha: SHA }, CFG, { git })
    expect(message.links[0]).toEqual({ label: 'Pull request', url: `https://github.com/${REPO}/pull/7` })
    expect(item).toBe('7')
  })

  it('without git history the title falls back to the short sha and the message still goes', () => {
    const git = () => {
      throw new Error('no git')
    }
    const { message, use, item } = deployMessage('live', { sha: SHA }, CFG, { git })
    expect(message.title).toBe(SHA.slice(0, 7))
    expect(message).not.toHaveProperty('picture')
    expect(use).toBe('')
    expect(item).toBe(SHA.slice(0, 7))
  })

  it('the use text is the added entry, so notify.py can read "Try it" from it', () => {
    const text = entry()
    const git = fakeGit({ [id(2)]: merge(5, id(1), { added: text }), [id(1)]: ROOT })
    expect(deployMessage('live', { sha: SHA }, CFG, { git }).use).toBe(text)
  })

  it('a changelog entry that names its screenshot gives the picture path', () => {
    const text = '# Shot\n\n- Shows the thing.\n\nLink: ' + PR(5) + '\nScreenshot: img/20261202-100000-x.png\n'
    const git = fakeGit({ [id(2)]: merge(5, id(1), { added: text }), [id(1)]: ROOT })
    const { message } = deployMessage('live', { sha: SHA }, CFG, { git })
    expect(message.picture).toEqual({ path: 'docs/changelogs/img/20261202-100000-x.png' })
  })

  it('a sha that is not a commit id is refused before any git call', () => {
    const git = fakeGit({})
    expect(() => deployMessage('live', { sha: '../../x' }, CFG, { git })).toThrow('bad sha')
    expect(git.calls).toHaveLength(0)
  })
})

describe('the CLI fallback', () => {
  it('a bad DEPLOY_SHA still writes a message whose headline url is https and whose item is valid', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-fallback-'))
    const root = fileURLToPath(new URL('../../', import.meta.url))
    execFileSync(process.execPath, [join(root, 'scripts/deploy-message.mjs'), 'live', dir], {
      cwd: root,
      env: { ...process.env, DEPLOY_SHA: 'zzz', NOTIFY_RUN_URL: '' },
      encoding: 'utf8',
    })
    const message = JSON.parse(readFileSync(join(dir, 'message.json'), 'utf8'))
    expect(message.headline.url).toMatch(/^https:\/\//)
    expect(message.title).toBe('production')
    expect(readFileSync(join(dir, 'item'), 'utf8')).toMatch(/^[A-Za-z0-9._-]{1,40}$/)
  })
})

describe('findScreenshot', () => {
  const PHOTO_SHA = 'a11392e1234567890abcdef'
  const REL = 'docs/changelogs/img/20261128-010101-demo.png'
  const fakeGitFs = (entries) => (args) => {
    if (args[0] === 'diff') return entries.map(([status, path]) => `${status}\t${path}`).join('\n')
    const path = args[1].split(':')[1]
    return entries.find(([, p]) => p === path)[2]
  }
  const E = 'docs/changelogs/20261128-010101-demo.md'
  it('returns the image of an added entry with a screenshot line', () => {
    expect(findScreenshot(PHOTO_SHA, { git: fakeGitFs([['A', E, 'Title\nScreenshot: img/20261128-010101-demo.png\n']]) })).toBe(REL)
    expect(findScreenshot(PHOTO_SHA, { git: fakeGitFs([['A', E, 'Screenshot: ![x](img/20261128-010101-demo.png)']]) })).toBe(REL)
  })
  it('returns nothing for "not needed", another name, a changed entry, a bad sha or a git error', () => {
    expect(findScreenshot(PHOTO_SHA, { git: fakeGitFs([['A', E, 'Screenshot: not needed, CI only']]) })).toBe('')
    expect(findScreenshot(PHOTO_SHA, { git: fakeGitFs([['A', E, 'Screenshot: img/../../x.png']]) })).toBe('')
    expect(findScreenshot(PHOTO_SHA, { git: fakeGitFs([['A', E, 'Screenshot: img/other.png']]) })).toBe('')
    expect(findScreenshot(PHOTO_SHA, { git: fakeGitFs([['M', E, 'Screenshot: img/20261128-010101-demo.png']]) })).toBe('')
    const never = vi.fn(() => 'A\tdocs/changelogs/x.md')
    for (const bad of ['--output=/tmp/x', '--upload-pack=x', 'HEAD', '', null, 'abc', 'a'.repeat(41), `${PHOTO_SHA}\n--output=x`]) {
      expect(findScreenshot(bad, { git: never })).toBe('')
    }
    expect(never).not.toHaveBeenCalled()
    const seen = []
    findScreenshot(PHOTO_SHA, { git: (args) => (seen.push(args), '') })
    expect(seen[0]).toContain('--end-of-options')
    expect(seen[0].indexOf('--end-of-options')).toBeLessThan(seen[0].indexOf(`${PHOTO_SHA}^1`))
    expect(findScreenshot(PHOTO_SHA, { git: () => { throw new Error('no') } })).toBe('')
  })
})
