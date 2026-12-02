// @vitest-environment node
// "Production is live and tested" says what shipped (issue #692). A fake git function, no network, no Telegram.
import { describe, it, expect } from 'vitest'
import { deployedChanges, alsoLine, buildMessage, messageFromEnv, cutCaption, CAPTION_MAX, DEFAULT_APP } from '../../scripts/notify-telegram.mjs'

const id = (n) => String(n).padStart(40, 'a')
const PR = (n) => `https://github.com/Shaked/x-thread-draft-tool/pull/${n}`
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

describe('the production messages use it', () => {
  const app = DEFAULT_APP
  const SHA = id(2)

  it('live: five lines with the title, the bullet, the extra titles and the PR link first', () => {
    const git = fakeGit({
      [id(2)]: merge(5, id(1), { added: entry() }),
      [id(1)]: merge(4, id(0), { files: ['docs/a.md'], added: entry({ title: 'Earlier docs merge', link: PR(4) }) }),
      [id(0)]: { ...ROOT, files: ['src/z.js'] },
    })
    const msg = messageFromEnv({ NOTIFY_KIND: 'live', NOTIFY_SHA: SHA, NOTIFY_RUN_URL: `${app.repoUrl}/actions/runs/1` }, { git })
    const lines = msg.plain.split('\n')
    expect(lines).toHaveLength(5)
    expect(lines[1]).toBe(`${SHA.slice(0, 7)} Share links open faster`)
    expect(lines[2]).toBe('Opening a share link no longer waits for the images.')
    expect(lines[3]).toBe('Also in this deploy: Earlier docs merge (PR 4)')
    expect(lines[4].startsWith(`Pull request: ${PR(5)} · Open production: `)).toBe(true)
  })

  it('failed: line 2 uses the changelog title', () => {
    const git = fakeGit({ [id(2)]: merge(5, id(1), { added: entry() }), [id(1)]: ROOT })
    const msg = messageFromEnv({ NOTIFY_KIND: 'failed', NOTIFY_SHA: SHA }, { git })
    expect(msg.plain.split('\n')[1]).toBe(`${SHA.slice(0, 7)} Share links open faster`)
  })

  it('a PR number without a link gets the repository pull request address', () => {
    const git = fakeGit({ [id(2)]: merge(7, id(1)), [id(1)]: ROOT })
    const msg = messageFromEnv({ NOTIFY_KIND: 'live', NOTIFY_SHA: SHA }, { git })
    expect(msg.plain).toContain(`Pull request: ${app.repoUrl}/pull/7`)
  })

  it('< > & in a title or bullet are escaped in the HTML and left as written in the plain text', () => {
    const git = fakeGit({
      [id(2)]: merge(5, id(1), { added: entry({ title: 'Fix <b> & "quotes"', bullet: 'Now a<b>c & d' }) }),
      [id(1)]: ROOT,
    })
    const msg = messageFromEnv({ NOTIFY_KIND: 'live', NOTIFY_SHA: SHA }, { git })
    expect(msg.html).toContain('Fix &lt;b&gt; &amp; &quot;quotes&quot;')
    expect(msg.html).toContain('Now a&lt;b&gt;c &amp; d')
    expect(msg.html).not.toMatch(/<b>c|a<b>/)
    expect(msg.plain).toContain('Now a<b>c & d')
  })

  it('without git history it falls back to NOTIFY_TITLE and still sends', () => {
    const git = () => {
      throw new Error('no git')
    }
    const msg = messageFromEnv({ NOTIFY_KIND: 'live', NOTIFY_SHA: SHA, NOTIFY_TITLE: 'Fallback title' }, { git })
    expect(msg.plain.split('\n')[1]).toBe(`${SHA.slice(0, 7)} Fallback title`)
  })

  it('the photo caption is at most 1024 characters, even for the longest allowed text', () => {
    const long = (c) => c.repeat(400)
    const msg = buildMessage('live', {
      sha: SHA,
      title: long('<'),
      line: long('&'),
      prUrl: PR(5),
      also: [{ title: long('>'), pr: '1' }, { title: long('"'), pr: '2' }],
      more: 12,
      runUrl: `${app.repoUrl}/actions/runs/1`,
    }, app)
    const caption = cutCaption(msg.html)
    // Count visible characters with a small scanner: a tag counts 0, an entity counts 1.
    let visible = 0
    let inTag = false
    let inEntity = false
    for (const ch of caption) {
      if (inTag) inTag = ch !== '>'
      else if (inEntity) inEntity = ch !== ';'
      else if (ch === '<') inTag = true
      else {
        visible += 1
        inEntity = ch === '&'
      }
    }
    expect(visible).toBeLessThanOrEqual(CAPTION_MAX)
    expect(msg.html.length).toBeLessThan(4096)
  })
})
