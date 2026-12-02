// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { labelMessage, run } from '../../scripts/notify-label.mjs'
import { buildMessage, PREVIEW_URL, MAX_TITLE } from '../../scripts/notify-telegram.mjs'

const TOKEN = '123456:FAKE-TEST-TOKEN'
const OWNER = 'Owner-Login'
const PR_URL = 'https://github.com/Owner-Login/repo/pull/12'
const ISSUE_URL = 'https://github.com/Owner-Login/repo/issues/34'

const base = { sender: OWNER, owner: OWNER, title: 'Add the thing', url: PR_URL }

describe('labelMessage', () => {
  it('picks the preview kind for try-preview on a PR', () => {
    expect(labelMessage({ ...base, label: 'try-preview', isPr: true })).toEqual({
      kind: 'preview',
      data: { title: 'Add the thing', url: PR_URL },
    })
  })

  it('picks the owner kind for an issue and for a PR', () => {
    expect(labelMessage({ ...base, label: 'owner', isPr: false, url: ISSUE_URL })).toEqual({
      kind: 'owner',
      data: { title: 'Add the thing', url: ISSUE_URL },
    })
    expect(labelMessage({ ...base, label: 'owner', isPr: true })).toEqual({
      kind: 'owner',
      data: { title: 'Add the thing', url: PR_URL },
    })
  })

  it('sends nothing for try-preview on an issue', () => {
    expect(labelMessage({ ...base, label: 'try-preview', isPr: false, url: ISSUE_URL })).toBeNull()
  })

  it('picks the cleanup kind for cleanup-pr on a PR, with the body for the summary line', () => {
    expect(labelMessage({ ...base, label: 'cleanup-pr', isPr: true, body: 'Summary: x' })).toEqual({
      kind: 'cleanup',
      data: { title: 'Add the thing', url: PR_URL, body: 'Summary: x' },
    })
  })

  it('sends nothing for cleanup-pr on an issue, or when someone other than the owner adds it', () => {
    expect(labelMessage({ ...base, label: 'cleanup-pr', isPr: false, url: ISSUE_URL })).toBeNull()
    expect(labelMessage({ ...base, label: 'cleanup-pr', isPr: true, sender: 'someone-else' })).toBeNull()
  })

  it('sends nothing for any other label', () => {
    for (const label of ['bug', 'task', 'stop', '']) {
      expect(labelMessage({ ...base, label, isPr: true })).toBeNull()
    }
  })

  it('sends nothing when the sender is not the repository owner', () => {
    expect(labelMessage({ ...base, sender: 'someone-else', label: 'owner' })).toBeNull()
    expect(labelMessage({ ...base, sender: '', label: 'owner' })).toBeNull()
    expect(labelMessage({ ...base, owner: '', label: 'owner' })).toBeNull()
  })

  it('matches the owner login without regard to case', () => {
    expect(labelMessage({ ...base, sender: 'owner-login', label: 'owner' })).toEqual({
      kind: 'owner',
      data: { title: 'Add the thing', url: PR_URL },
    })
  })

  it('passes a markup-like title through unchanged (the template escapes it later)', () => {
    const title = '*bold* <b>x</b> [link](http://e.x) `code`'
    expect(labelMessage({ ...base, title, label: 'owner' }).data.title).toBe(title)
  })

  it('a 5000-character title is cut to MAX_TITLE, and the PR link survives the template', () => {
    const long = 'é😀'.repeat(2500)
    const { kind, data } = labelMessage({ ...base, title: long, label: 'owner' })
    const msg = buildMessage(kind, data)
    expect(msg.html).toContain(PR_URL)
    expect(Array.from(msg.plain.split('\n')[1]).length).toBe(MAX_TITLE)
    expect(msg.html.length).toBeLessThan(4096)
  })
})

const isTelegram = (url) => new URL(url).hostname === 'api.telegram.org'

function fakeFetch(...answers) {
  const list = answers.length ? answers : [{ status: 200 }]
  return vi.fn(async () => {
    const a = list.shift() || list[list.length - 1]
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => ({}) }
  })
}

function logger() {
  const lines = []
  return { lines, log: (line) => lines.push(String(line)) }
}

describe('run', () => {
  const env = {
    LABEL_NAME: 'owner',
    SENDER_LOGIN: OWNER,
    OWNER_LOGIN: OWNER,
    TARGET_IS_PR: 'true',
    TARGET_TITLE: 'T',
    TARGET_URL: PR_URL,
    TELEGRAM_BOT_TOKEN: TOKEN,
    TELEGRAM_CHAT_ID: '42',
  }

  it('skips with no call when the Telegram secrets are missing', async () => {
    const fetchImpl = fakeFetch()
    const { lines, log } = logger()
    const result = await run({ ...env, TELEGRAM_BOT_TOKEN: '' }, { fetchImpl, log })
    expect(result).toBe('skipped')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(lines).toEqual(['notify skipped: no Telegram secrets'])
  })

  it('skips with no call for a label event that sends nothing', async () => {
    const fetchImpl = fakeFetch()
    const { lines, log } = logger()
    expect(await run({ ...env, LABEL_NAME: 'bug' }, { fetchImpl, log })).toBe('skipped')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(lines).toEqual(['notify skipped: this label event sends nothing'])
  })

  it('sends the owner notice as HTML with the PR link', async () => {
    const fetchImpl = fakeFetch({ status: 200 })
    const { lines, log } = logger()
    expect(await run({ ...env, LABEL_NAME: 'cleanup-pr' }, { fetchImpl, log })).toBe('sent')
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body)
    expect(body.parse_mode).toBe('HTML')
    expect(body.text).toContain(`href="${PR_URL}"`)
    expect(lines).toEqual(['notify sent'])
  })

  describe('owner label settle check (fake REST, fake Telegram, settle 0)', () => {
    const FOOT = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_'
    const ask = { event: 'commented', created_at: '2026-12-01T09:00:00Z', user: { login: OWNER }, html_url: `${ISSUE_URL}#issuecomment-9`, body: `## What is decided\nWhich colour ships\n\n## Blocked on you\nPick one.${FOOT}` }
    const label = (t) => ({ event: 'labeled', created_at: t, label: { name: 'owner' } })
    const ownerEnv = { ...env, TARGET_IS_PR: 'false', TARGET_URL: ISSUE_URL, GITHUB_TOKEN: 'FAKE', ITEM_NUMBER: '34', REPO: 'o/r', NOTIFY_SETTLE_SECONDS: '0' }
    const world = (item, timeline) => {
      const calls = []
      const fetchImpl = vi.fn(async (url) => {
        calls.push(url)
        if (isTelegram(url)) return { ok: true, status: 200, json: async () => ({}) }
        return { ok: true, status: 200, json: async () => (url.includes('/timeline') ? timeline : { html_url: ISSUE_URL, labels: [{ name: 'owner' }], state: 'open', ...item }) }
      })
      return { fetchImpl, calls }
    }
    const telegramCalls = (calls) => calls.filter((u) => isTelegram(u)).length

    it('sends once, names the ask and links the ask comment', async () => {
      const { fetchImpl, calls } = world({}, [ask, label('2026-12-01T09:01:00Z')])
      const { lines, log } = logger()
      expect(await run(ownerEnv, { fetchImpl, log })).toBe('sent')
      expect(telegramCalls(calls)).toBe(1)
      const tg = fetchImpl.mock.calls.find(([u]) => isTelegram(u))
      const body = JSON.parse(tg[1].body)
      expect(body.text).toContain('Needs you: Which colour ships')
      expect(body.text).toContain(`href="${ISSUE_URL}#issuecomment-9"`)
      expect(lines).toEqual(['notify sent'])
    })

    it.each([
      ['label removed', { labels: [] }, [ask], 'notify skipped: label removed'],
      ['closed', { state: 'closed' }, [ask, label('2026-12-01T09:01:00Z')], 'notify skipped: closed'],
      ['no open ask', {}, [label('2026-12-01T09:01:00Z')], 'notify skipped: no open ask'],
      ['already announced', {}, [ask, label('2026-12-01T09:01:00Z'), label('2026-12-01T09:30:00Z')], 'notify skipped: already announced'],
    ])('skips: %s', async (_name, item, timeline, line) => {
      const { fetchImpl, calls } = world(item, timeline)
      const { lines, log } = logger()
      expect(await run(ownerEnv, { fetchImpl, log })).toBe('skipped')
      expect(telegramCalls(calls)).toBe(0)
      expect(lines).toEqual([line])
    })

    it('skips when the item cannot be read, and waits the settle time first', async () => {
      const sleep = vi.fn(async () => {})
      const fetchImpl = vi.fn(async () => ({ ok: false, status: 500 }))
      const { lines, log } = logger()
      expect(await run({ ...ownerEnv, NOTIFY_SETTLE_SECONDS: '300' }, { fetchImpl, log, sleep })).toBe('skipped')
      expect(sleep).toHaveBeenCalledWith(300000)
      expect(lines[0]).toContain('could not read the item')
    })
  })

  it('sends the try-preview notice with the preview link first', async () => {
    const fetchImpl = fakeFetch({ status: 200 })
    const { log } = logger()
    await run({ ...env, LABEL_NAME: 'try-preview' }, { fetchImpl, log })
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body)
    expect(body.text.indexOf(PREVIEW_URL)).toBeLessThan(body.text.indexOf(PR_URL))
  })

  it('sends the cleanup notice with the summary line from the PR body', async () => {
    const fetchImpl = fakeFetch({ status: 200 })
    const { lines, log } = logger()
    const result = await run(
      { ...env, LABEL_NAME: 'cleanup-pr', TARGET_BODY: 'Summary: Drop dead helpers\n\nDetails' },
      { fetchImpl, log },
    )
    expect(result).toBe('sent')
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body)
    expect(body.text).toContain(`<b>Thread Draft</b> · <a href="${PR_URL}">Cleanup review ready</a>`)
    expect(body.text).toContain('\nT\n')
    expect(body.text).toContain('What it removes: Drop dead helpers')
    expect(body.text.endsWith('Needs you: review the PR, then merge or close it. Agents never merge a cleanup PR.')).toBe(true)
    expect(lines).toEqual(['notify sent'])
  })

  it('dry run prints the message, makes no call and never prints the token (issue #697)', async () => {
    const fetchImpl = fakeFetch({ status: 200 })
    const { lines, log } = logger()
    expect(await run({ ...env, NOTIFY_DRY_RUN: '1' }, { fetchImpl, log })).toBe('dry-run')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(lines.join('\n')).toContain(PR_URL)
    expect(lines[lines.length - 1]).toBe('notify dry run: not sent')
    expect(lines.join('\n')).not.toContain(TOKEN)
  })

  it('escapes a title with markup before it is sent', async () => {
    const fetchImpl = fakeFetch({ status: 200 })
    const { log } = logger()
    await run({ ...env, LABEL_NAME: 'try-preview', TARGET_TITLE: '<img src=x onerror=alert(1)>' }, { fetchImpl, log })
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body)
    expect(body.text).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(body.text).not.toContain('<img')
  })
})
