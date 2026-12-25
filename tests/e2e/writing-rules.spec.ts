// The writing rules (#1053) against the real local API, on a phone: the pages, and one full run over MCP, Settings and the editor. Jev is the
// stand-in of `npm run dev:api -- --fake-jev`. The flag `writing_rules` is on for the admin only while this file runs; no other spec reads it.
import { createHash, randomBytes } from 'node:crypto'
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'

// Both tests switch the same flag.
test.describe.configure({ mode: 'serial' })

const BASE = process.env.XT_BASE_URL ?? 'http://127.0.0.1:4173'
const APP_ORIGIN = new URL(BASE).origin === 'http://127.0.0.1:4173' ? 'http://127.0.0.1:8787' : new URL(BASE).origin
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

const cookieOf = async (request: APIRequestContext, login: string, admin: boolean) => {
  const session = await request.post(`${BASE}/api/dev/session`, { data: { login, admin }, headers: { origin: APP_ORIGIN } })
  const cookie = session.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie')?.value.match(/xt_session=([^;]+)/)?.[1]
  expect(cookie, `session of ${login}`).toBeTruthy()
  return cookie!
}
const setFlag = async (request: APIRequestContext, cookie: string, value: 'on' | 'off') => {
  const set = await request.post(`${BASE}/api/admin/flags`, { data: { name: 'writing_rules', value }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}`, 'x-xt-admin': '1' } })
  expect(set.ok(), `set the flag ${value}`).toBeTruthy()
}
const phoneOf = async (browser: Browser, cookie: string) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, serviceWorkers: 'block' })
  await context.addCookies([{ name: 'xt_session', value: cookie, url: BASE }])
  await context.route(`${new URL(BASE).origin}/api/**`, async (route) => {
    if (route.request().method() === 'GET') return route.continue()
    return route.fulfill({ response: await route.fetch({ headers: { ...route.request().headers(), origin: APP_ORIGIN } }) })
  })
  return context
}

test('a rule is added, turned off, changed and deleted from the menu on, at 390 px and with no sideways scroll at 320 px', async ({ browser, request }) => {
  const cookie = await cookieOf(request, 'rules-admin', true)
  const context = await phoneOf(browser, cookie)
  try {
    await setFlag(request, cookie, 'on')
    const page = await context.newPage()
    const title = `בלי הייפ ${Date.now()}`
    await page.goto(BASE)
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await page.getByRole('link', { name: 'Writing rules' }).click()
    await page.getByRole('link', { name: 'New rule' }).click()

    await page.getByLabel('Name').fill(title)
    await page.getByLabel('Check', { exact: true }).selectOption({ label: 'Pattern (regular expression)' })
    await page.getByLabel('Pattern').fill('מהפכני(')
    const saveButton = page.getByRole('button', { name: 'Save rule' })
    const box = await saveButton.boundingBox()
    expect(box!.y + box!.height, 'Save rule is on the first screen').toBeLessThanOrEqual(664)
    await saveButton.click()
    await expect(page.getByText(/^Cannot be used: /)).toBeVisible()
    await expect(page.getByLabel('Pattern')).toBeFocused()
    await page.getByLabel('Pattern').fill('מהפכני')
    await saveButton.click()

    const use = page.getByRole('switch', { name: `Use rule: ${title}` })
    await expect(use).toBeVisible()

    // Check rules in the editor: the finding of this rule, and a tap that goes to the word.
    const made = await request.post(`${BASE}/api/drafts`, { data: { title: 'Rules', posts: [{ id: 'p1', text: 'שלום' }, { id: 'p2', text: 'זה כלי מהפכני ממש' }] }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}` } })
    expect(made.ok(), 'make a draft').toBeTruthy()
    await page.goto(`${BASE}/draft/${(await made.json()).draft?.id ?? ''}`)
    // The tools row is one line on a phone, inside the page gutter: the text buttons share the width and Lock is a 44 px icon button at the end.
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 664 })
      const check = (await page.getByRole('button', { name: 'Check rules' }).boundingBox())!
      const lockBox = (await page.getByRole('button', { name: 'Lock this draft' }).boundingBox())!
      expect([check.y, check.height, lockBox.width, lockBox.height], `one line at ${width} px`).toEqual([lockBox.y, 44, 44, 44])
      const first = (await page.locator('.editor-tools button').first().boundingBox())! // "Mark words" when marks are on, else "Check rules"
      expect([first.x, lockBox.x + lockBox.width], `gutter at ${width} px`).toEqual([16, width - 16])
    }
    await page.getByRole('button', { name: 'Check rules' }).click()
    const row = page.getByRole('dialog').getByRole('region', { name: 'Post 2' }).getByRole('button', { name: title })
    await expect(row).toBeVisible()
    await page.setViewportSize({ width: 320, height: 548 })
    expect(await page.getByRole('dialog').evaluate((panel) => panel.scrollWidth <= panel.clientWidth), 'the check at 320 px').toBe(true)
    await page.setViewportSize({ width: 390, height: 664 })
    await row.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => {
      const box = document.activeElement as HTMLTextAreaElement
      return box.value.slice(box.selectionStart, box.selectionEnd)
    })).toBe('מהפכני')
    await page.goto(`${BASE}/settings/rules`)
    await use.click()
    await expect(use).toHaveAttribute('aria-checked', 'false')
    await expect(use).not.toHaveAttribute('aria-disabled', 'true')
    await page.reload()
    await expect(use).toHaveAttribute('aria-checked', 'false')

    await page.getByRole('button', { name: 'Test rules' }).click()
    await expect(page.getByText(/ rules? passed\. /)).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: title }).getByText('No examples')).toBeVisible()

    await page.setViewportSize({ width: 320, height: 548 })
    expect(await fits(page), 'the list at 320 px').toBe(true)
    await page.getByRole('link', { name: title }).click()
    await page.getByLabel('Name').fill(`${title} 2`)
    expect(await fits(page), 'the form at 320 px').toBe(true)
    await saveButton.click()
    await page.getByRole('link', { name: `${title} 2` }).click()
    await page.getByRole('button', { name: 'Delete rule' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete rule' }).click()
    await expect(page.getByRole('region', { name: 'Voice' })).toBeVisible()
    await expect(page.getByText(title)).toHaveCount(0)
  } finally {
    await context.close()
    await setFlag(request, cookie, 'off')
  }
})

/** An access token for /api/mcp, as an AI app gets it: register, the consent page of the signed-in account, then the code. */
const connect = async (request: APIRequestContext, cookie: string) => {
  const api = `${APP_ORIGIN}/api/oauth`
  const redirect = 'http://localhost:4000/cb'
  const verifier = randomBytes(48).toString('base64url')
  const { client_id: client } = await (await request.post(`${api}/register`, { data: { client_name: 'Full run', redirect_uris: [redirect] } })).json()
  const params = { response_type: 'code', client_id: client, redirect_uri: redirect, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 's' }
  const headers = { origin: APP_ORIGIN, cookie: `xt_session=${cookie}` }
  const consent = await (await request.get(`${api}/authorize`, { params, headers })).text()
  const form = { request: consent.match(/action="\/api\/oauth\/authorize">\s*<input type="hidden" name="request" value="([^"]+)"/)![1], decision: 'approve' }
  const approved = await request.post(`${api}/authorize`, { form, headers, maxRedirects: 0 })
  const code = new URL(approved.headers().location).searchParams.get('code')!
  const answer = await request.post(`${api}/token`, { form: { grant_type: 'authorization_code', code, client_id: client, redirect_uri: redirect, code_verifier: verifier } })
  return (await answer.json()).access_token as string
}

test('a preset is made on the rules page, takes rules in one save, a draft is attached to it and keeps it, it is renamed and deleted, at 390 px', async ({ browser, request }) => {
  const cookie = await cookieOf(request, 'rules-admin', true)
  const context = await phoneOf(browser, cookie)
  const headers = { origin: APP_ORIGIN, cookie: `xt_session=${cookie}` }
  const named = async (title: string) => (await (await request.get(`${BASE}/api/writing-rules`, { headers })).json()).rules.find((rule: { title: string }) => rule.title === title).presets
  try {
    await setFlag(request, cookie, 'on')
    const page = await context.newPage()
    const name = `שרשור X ${Date.now()}`
    await page.goto(`${BASE}/settings/rules`)
    const presets = page.getByRole('region', { name: 'Presets' })
    const make = presets.getByRole('link', { name: 'New preset' })
    const box = await make.boundingBox()
    expect(box!.y + box!.height, 'New preset is on the first screen').toBeLessThanOrEqual(608)
    await expect(presets.getByRole('link', { name: 'Default' })).toBeVisible()
    await make.click()

    // A preset can be made before it has a rule.
    await page.getByLabel('Name').fill(name)
    await page.getByRole('button', { name: 'Save preset' }).click()
    await expect(presets.getByRole('listitem').filter({ hasText: name })).toContainText('0 rules')
    await presets.getByRole('link', { name }).click()
    await page.getByRole('checkbox', { name: 'Sounds like a person' }).check()
    await page.getByRole('checkbox', { name: 'No open marks' }).check()
    // The settings for an AI app: the language of the writing, and how many times it fixes and checks again.
    await expect(page.getByLabel('Fixes by an AI app')).toHaveValue('3')
    await page.getByLabel('Language', { exact: true }).selectOption('he')
    await page.getByLabel('Fixes by an AI app').selectOption('5')
    await page.getByRole('button', { name: 'Save preset' }).click()
    await expect(presets.getByRole('listitem').filter({ hasText: name })).toContainText('2 rules')
    expect(await named('Sounds like a person')).toEqual([name])
    const kept = (await (await request.get(`${BASE}/api/writing-rules`, { headers })).json()).presets.find((one: { name: string }) => one.name === name)
    expect(kept).toMatchObject({ language: 'he', fix_attempts: 5 })
    await presets.getByRole('link', { name }).click()
    await expect(page.getByLabel('Language', { exact: true })).toHaveValue('he')
    await expect(page.getByLabel('Fixes by an AI app')).toHaveValue('5')
    await page.goBack()
    expect(await fits(page)).toBe(true)

    // A draft starts on the default preset; the chooser attaches it, and the next time the panel opens the server says so.
    const made = await request.post(`${BASE}/api/drafts`, { data: { title: 'Presets', posts: [{ id: 'p1', text: 'שלום' }] }, headers })
    const draft = (await made.json()).draft?.id ?? ''
    const attached = async () => (await (await request.get(`${BASE}/api/drafts/${draft}/rule-check`, { headers })).json()).preset
    await page.goto(`${BASE}/draft/${draft}`)
    await page.getByRole('button', { name: 'Check rules' }).click()
    const chooser = page.getByRole('dialog').getByLabel('Preset')
    await expect(chooser).toHaveValue('Default')
    await chooser.selectOption(name)
    await expect.poll(attached).toBe(name)
    expect(await page.getByRole('dialog').evaluate((panel) => panel.scrollWidth <= panel.clientWidth), 'the check at 390 px').toBe(true)
    await page.reload()
    await page.getByRole('button', { name: 'Check rules' }).click()
    await expect(page.getByRole('dialog').getByLabel('Preset')).toHaveValue(name)

    // A new name, and one rule fewer: the draft follows the name.
    await page.goto(`${BASE}/settings/rules`)
    await presets.getByRole('link', { name }).click()
    await expect(page.getByRole('checkbox', { name: 'No open marks' })).toBeChecked()
    await page.getByLabel('Name').fill(`${name} חדש`)
    await page.getByRole('checkbox', { name: 'No open marks' }).uncheck()
    await page.getByRole('button', { name: 'Save preset' }).click()
    await expect(presets.getByRole('listitem').filter({ hasText: `${name} חדש` })).toContainText('1 rule')
    expect(await named('No open marks')).toEqual([])
    expect(await named('Sounds like a person')).toEqual([`${name} חדש`])
    expect(await attached()).toBe(`${name} חדש`)

    // Deleted: its rule and its draft are of the default preset again.
    await presets.getByRole('link', { name: `${name} חדש` }).click()
    await page.getByRole('button', { name: 'Delete preset' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete preset' }).click()
    await expect(presets.getByRole('link', { name: 'New preset' })).toBeVisible()
    await expect(presets.getByRole('link', { name: `${name} חדש` })).toHaveCount(0)
    expect(await named('Sounds like a person')).toEqual([])
    expect(await attached()).toBe('Default')
  } finally {
    await setFlag(request, cookie, 'off')
    await context.close()
  }
})

test('full run: an AI app adds a rule and checks a draft, its owner sees both on the web and asks Jev, and another account sees none of it', async ({ browser, request }) => {
  const cookie = await cookieOf(request, 'rules-admin', true)
  const other = await cookieOf(request, 'rules-other', false)
  const title = `No synergy ${Date.now()}`
  const appOf = async (session: string) => {
    const token = await connect(request, session)
    const send = async (method: string, params: object) => {
      const headers = { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }
      return (await request.post(`${APP_ORIGIN}/api/mcp`, { headers, data: { jsonrpc: '2.0', id: 1, method, params } })).json()
    }
    return {
      tools: async () => (await send('tools/list', {})).result.tools.map((tool: { name: string }) => tool.name).filter((name: string) => name.includes('writing_rules')),
      raw: (name: string, args: object) => send('tools/call', { name, arguments: args }),
      // Only the text parts, as an app without cards reads them.
      call: async (name: string, args: object) => JSON.parse((await send('tools/call', { name, arguments: args })).result.content[0].text)
    }
  }
  const owner = await phoneOf(browser, cookie)
  const stranger = await phoneOf(browser, other)
  let ruleId: string | undefined
  const app = await appOf(cookie)
  try {
    await setFlag(request, cookie, 'on')
    expect(await app.tools()).toEqual(['get_writing_rules', 'edit_writing_rules', 'check_writing_rules', 'test_writing_rules'])
    const rule = {
      title, category: 'vocabulary', check_type: 'deterministic', severity: 'error', config: { matcher: 'banned_words', words: ['synergy'] },
      examples: [{ expect: 'fail', posts: ['pure synergy'] }, { expect: 'pass', posts: ['plain words'] }]
    }
    ruleId = (await app.call('edit_writing_rules', { save: [rule] })).saved[0].id

    // The app checks a draft, and answers one question itself.
    const made = await request.post(`${BASE}/api/drafts`, { data: { title: 'Full run', posts: [{ id: 'p1', text: 'We love synergy' }, { id: 'p2', text: 'A stiff post jev-fail' }] }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}` } })
    const draftId = (await made.json()).draft.id
    const check = await app.call('check_writing_rules', { id: draftId })
    expect(check.findings).toContainEqual(expect.objectContaining({ rule_id: ruleId, post_index: 1, match: 'synergy', severity: 'error' }))
    const voice = check.questions.find((one: { rule_id: string }) => one.rule_id === 'default:voice')
    const failures = [{ post_id: 'p2', evidence: 'A stiff post', feedback: 'Say it shorter' }]
    await app.call('check_writing_rules', { id: draftId, version: check.version, verdicts: [{ rule_id: voice.rule_id, rule_version: voice.rule_version, result: 'fail', failures }] })

    // Its owner finds the rule in Settings and tests every rule, those for an AI with Jev.
    const page = await owner.newPage()
    await page.goto(`${BASE}/settings/rules`)
    const row = page.getByRole('listitem').filter({ hasText: title })
    await expect(row).toBeVisible()
    await page.getByRole('button', { name: 'Test rules' }).click()
    await expect(row.getByText('Test passed')).toBeVisible()
    await expect(page.getByText('Not tested')).toHaveCount(0)

    // The editor shows the finding of the app and the answer of the AI app, then what Jev says.
    await page.goto(`${BASE}/draft/${draftId}`)
    await page.getByRole('button', { name: 'Check rules' }).click()
    const panel = page.getByRole('dialog')
    await expect(panel.getByRole('region', { name: 'Post 1' }).getByRole('button', { name: title })).toBeVisible()
    await expect(panel.getByText('Say it shorter')).toBeVisible()
    await expect(panel.getByText('No answer yet')).not.toHaveCount(0)
    await panel.getByRole('button', { name: 'Judge', exact: true }).click()
    await expect(panel.getByText('Failed. The chance that it passes is 10%.').first()).toBeVisible()
    await expect(panel.getByText('No answer yet')).toHaveCount(0)
    const judged = await app.call('check_writing_rules', { id: draftId })
    // The answer with reasons decides: the rule the AI app failed is the only thing to fix. What Jev alone failed is a question for the app.
    expect(judged.failed.map((one: { rule_id: string, judge: string }) => [one.rule_id, one.judge === 'jev'])).toEqual([['default:voice', false]])
    for (const one of judged.questions) expect(one).toMatchObject({ jev: 'fail' })
    expect(judged.questions.map((one: { rule_id: string }) => one.rule_id)).not.toContain('default:voice')

    // Another account has no tools, no page, no button, and no way to the draft or the rule.
    const theirs = await appOf(other)
    expect(await theirs.tools()).toEqual([])
    for (const [name, args] of [['get_writing_rules', {}], ['check_writing_rules', { id: draftId }]] as const) {
      expect(JSON.stringify(await theirs.raw(name, args))).toMatch(/unknown tool/i)
    }
    const theirPage = await stranger.newPage()
    await theirPage.goto(`${BASE}/settings/rules`)
    await expect(theirPage).toHaveURL(`${BASE}/`)
    await theirPage.getByRole('button', { name: 'Menu', exact: true }).click()
    await expect(theirPage.getByRole('link', { name: 'API tokens' })).toBeVisible()
    await expect(theirPage.getByRole('link', { name: 'Writing rules' })).toHaveCount(0)
    await expect(theirPage.getByText(title)).toHaveCount(0)
  } finally {
    // The rule can only be deleted while the flag is on, and the flag must go off whatever happens.
    try {
      if (ruleId) await app.raw('edit_writing_rules', { delete: [ruleId] })
      await owner.close()
      await stranger.close()
    } finally {
      await setFlag(request, cookie, 'off')
    }
  }
})

// ---- The loop of a check, closed: what the panel says against what the API answers ---------------------------------------------
// With XT_REAL_JEV=1 the local API asks the real Jev (workflow "Rule check with the real Jev"); else the stand-in. The texts are ours.
const REAL = process.env.XT_REAL_JEV === '1'
const BADGES = { pass: 'Passed', fail: 'Failed', unsure: 'Not sure', not_applicable: 'Does not apply' }
type Answer = { judge: string, status: 'current' | 'partial' | 'outdated', result: keyof typeof BADGES, posts: { post_id: string, result: string }[] | null }
type Check = { findings: unknown[], unfinished: unknown[], questions: { rule_id: string, title: string, answers: Answer[] }[] }

/** The outcome of a whole check, worked out here from the API's answer and not by the app: problems, open (something has no full answer) or clear. */
const outcomeOf = ({ findings, unfinished, questions }: Check) => {
  const answers = questions.flatMap((one) => one.answers)
  if (findings.length > 0 || answers.some((one) => one.status !== 'outdated' && (one.result === 'fail' || one.result === 'unsure'))) return 'problems'
  // As the server's own `unanswered`: a question is settled by one current answer that is sure. An old answer beside it changes nothing.
  const settled = questions.every((one) => one.answers.some((answer) => answer.status === 'current' && (answer.result === 'pass' || answer.result === 'not_applicable')))
  return unfinished.length === 0 && settled ? 'clear' : 'open'
}

/** Reads the check from the API and holds the open panel to it: the summary, the badge of every answer, and a row for whatever did not pass. */
const panelAgrees = async (page: Page, request: APIRequestContext, cookie: string, draftId: string) => {
  const panel = page.getByRole('dialog')
  const check: Check = await (await request.get(`${BASE}/api/drafts/${draftId}/rule-check`, { headers: { cookie: `xt_session=${cookie}` } })).json()
  await expect(panel.locator('[data-outcome]'), 'the summary covers the questions too').toHaveAttribute('data-outcome', outcomeOf(check))
  for (const { title, answers } of check.questions) {
    const block = panel.locator('.rule-check__question').filter({ has: page.getByText(title, { exact: true }) })
    if (answers.length === 0) await expect(block.getByText('No answer yet'), title).toBeVisible()
    // A question that is settled shows only the answers that settle it: an old or partial one beside them is left out.
    const settled = answers.some((one) => one.status === 'current' && (one.result === 'pass' || one.result === 'not_applicable')) && !answers.some((one) => one.status !== 'outdated' && (one.result === 'fail' || one.result === 'unsure'))
    for (const { status, result, posts } of answers.filter((one) => (settled ? one.status === 'current' : one.status !== 'outdated'))) {
      const badge = status === 'partial' && result !== 'fail' ? 'Not complete' : BADGES[result]
      await expect(block.getByText(badge, { exact: true }), `${title}: ${result}`).toBeVisible()
      // Whatever did not pass has a row that says where, an answer about the whole thread too, and every such post has its button
      // (posts with the same result share one row). The posts of these drafts are p1, p2 and so on.
      if (result === 'fail' || result === 'unsure') expect(await block.locator('.rule-check__rows > li').count(), `${title}: a row that says where`).toBeGreaterThanOrEqual(1)
      for (const post of (posts ?? []).filter((one) => one.result === 'fail' || one.result === 'unsure')) {
        await expect(block.getByRole('button', { name: new RegExp(`Post ${post.post_id.slice(1)}\\b`) }).first(), `${title}: post ${post.post_id}`).toBeVisible()
      }
    }
  }
  return check
}

test('the panel says what the check says, before Jev, after one post and after the whole thread', { tag: '@real-jev' }, async ({ browser, request }, testInfo) => {
  test.setTimeout(120_000)
  const cookie = await cookieOf(request, 'rules-admin', true)
  const context = await phoneOf(browser, cookie)
  const text = REAL
    ? ['Our app took 9 seconds to open. Now it takes 1. Here is what we changed.', 'We put an LRU in front of the RDS read path to flatten p99 under fan-out.', 'קודם הפסקנו לטעון את כל הטיוטות בהתחלה. רק זה חסך 5 שניות.']
    : ['A plain post about tests.', 'A stiff post jev-fail', 'A vague post jev-unsure']
  try {
    await setFlag(request, cookie, 'on')
    const make = async (texts: string[]) => {
      const made = await request.post(`${BASE}/api/drafts`, { data: { title: 'Loop', posts: texts.map((one, i) => ({ id: `p${i + 1}`, text: one })) }, headers: { origin: APP_ORIGIN, cookie: `xt_session=${cookie}` } })
      return (await made.json()).draft.id as string
    }
    const page = await context.newPage()
    const panel = page.getByRole('dialog')
    const judge = async (scope: string) => {
      await panel.getByLabel('Ask Jev about').selectOption({ label: scope })
      const answered = page.waitForResponse((response) => response.url().endsWith('/rule-check/judge'))
      await panel.getByRole('button', { name: 'Judge', exact: true }).click()
      expect((await answered).status(), `Jev answers about ${scope}`).toBe(200)
    }

    const draftId = await make(text)
    await page.goto(`${BASE}/draft/${draftId}`)
    await page.getByRole('button', { name: 'Check rules' }).click()
    // Nothing is answered yet, so the panel may not say that all is well.
    expect(outcomeOf(await panelAgrees(page, request, cookie, draftId))).toBe('open')

    // One post alone: the questions about each post are answered in part, the one about the thread not at all.
    await judge('Post 1')
    await expect(panel.getByText('Judge the whole thread to complete this').first()).toBeVisible()
    expect(outcomeOf(await panelAgrees(page, request, cookie, draftId))).not.toBe('clear')

    await judge('The whole thread')
    await expect(panel.getByText('No answer yet')).toHaveCount(0)
    const judged = await panelAgrees(page, request, cookie, draftId)
    const results = judged.questions.map((one) => `${one.title}: ${one.answers.map((answer) => `${answer.judge} ${answer.status} ${answer.result}`).join(', ')}`)
    await testInfo.attach('answers', { body: results.join('\n'), contentType: 'text/plain' })
    for (const one of judged.questions) expect(one.answers.filter((answer) => answer.judge === 'jev' && answer.status === 'current'), `Jev answered: ${one.title}`).toHaveLength(1)
    if (REAL) return console.log(results.join('\n'))

    // The stand-in fails post 2 and is not sure about post 3, so both show, and the thread that holds them fails as a whole.
    expect(outcomeOf(judged)).toBe('problems')
    const voice = panel.locator('.rule-check__question').filter({ has: page.getByText('Sounds like a person', { exact: true }) })
    await expect(voice.getByRole('button', { name: /Post 2.*Failed\. The chance that it passes is 10%\./ })).toBeVisible()
    await expect(voice.getByRole('button', { name: /Post 3.*Not sure if it passes\./ })).toBeVisible()
    const thread = panel.locator('.rule-check__question').filter({ has: page.getByText('The thread holds together', { exact: true }) })
    await expect(thread.locator('.rule-check__rows').getByText('The whole thread')).toBeVisible()
    await expect(panel.locator('.rule-check__question').first().getByText('Failed', { exact: true }), 'what failed comes first').toBeVisible()

    // A draft that Jev passes whole is the only one that the panel may call clear.
    const fine = await make(['A plain post about tests.', 'Another plain post.'])
    await page.goto(`${BASE}/draft/${fine}`)
    await page.getByRole('button', { name: 'Check rules' }).click()
    await judge('The whole thread')
    await expect(panel.getByText('No answer yet')).toHaveCount(0)
    expect(outcomeOf(await panelAgrees(page, request, cookie, fine))).toBe('clear')
  } finally {
    await context.close()
    await setFlag(request, cookie, 'off')
  }
})
