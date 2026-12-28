import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { addMark, adminCookie, adminHeaders, api, BASE, box, clearMarks, hebrewDraftId, marksOn, noSidewaysScroll, OUT, useMarks, wordSpan, writesFromAppOrigin } from './draft-marks-kit'

useMarks(['mark_kinds', 'mark_media'])

const VIDEO = process.env.XT_VIDEO === '1'
const POINTER = '/exec-daemon/cursor-pointer.js'
type Marker = { id: string; label: string; from: string | null }

async function markers(): Promise<Marker[]> {
  const answer = await api.get('/api/mark-kinds', { headers: adminHeaders() })
  expect(answer.ok(), await answer.text()).toBeTruthy()
  return (await answer.json()).markers as Marker[]
}

test.beforeEach(async () => {
  for (const marker of await markers()) {
    const removed = await api.delete(`/api/mark-kinds/${marker.id}`, { headers: adminHeaders() })
    expect(removed.ok(), await removed.text()).toBeTruthy()
  }
  await clearMarks()
})

async function openPage(browser: Browser, width: number) {
  const size = { width, height: 844 }
  const context = await browser.newContext({ viewport: size, hasTouch: width <= 390, deviceScaleFactor: 2, serviceWorkers: 'block', ...(VIDEO ? { recordVideo: { dir: path.join(OUT, 'video'), size } } : {}) })
  if (VIDEO && existsSync(POINTER)) await context.addInitScript({ path: POINTER })
  await context.addCookies([{ name: 'xt_session', value: adminCookie, url: BASE }])
  await writesFromAppOrigin(context)
  const page = await context.newPage()
  return { context, page }
}
const press = async (target: Locator) => {
  if (VIDEO) {
    await target.hover()
    await target.page().waitForTimeout(700)
  }
  await target.click()
}

test('make a marker, mark words with it, then let Jev suggest one from past notes (390 px)', async ({ browser }) => {
  test.setTimeout(120_000)
  const { context, page } = await openPage(browser, 390)
  try {
    await page.goto(`${BASE}/settings/markers`)
    await expect(page.getByRole('heading', { name: 'Markers', level: 1 })).toBeVisible()
    await press(page.getByRole('button', { name: 'New marker' }))
    await page.getByLabel('Name').fill('Say it plainly')
    await page.getByLabel('What the AI should do').fill('Use everyday words a reader already knows.')
    await press(page.getByRole('button', { name: 'Add marker' }))
    await expect(page.getByRole('button', { name: 'Edit Say it plainly' })).toBeVisible()
    expect(await noSidewaysScroll(page)).toBe(true)
    const [marker] = await markers()
    expect(marker).toMatchObject({ label: 'Say it plainly', from: null })

    await page.addInitScript(() => localStorage.setItem('xt-draft-mode', 'mark'))
    await page.goto(`${BASE}/draft/${hebrewDraftId}`)
    const colours = page.getByRole('group', { name: 'Mark colour' })
    await expect(colours.getByRole('radio')).toHaveCount(6)
    await press(colours.locator('.ui-swatch__option').filter({ hasText: 'Say it plainly' }))
    await expect(colours.getByRole('radio', { name: 'Say it plainly' })).toBeChecked()
    await press(wordSpan(page, 1, 'הכלי'))
    await expect(page.locator('mark.mark--custom')).toHaveText('הכלי')
    await expect(page.getByRole('button', { name: /^Say it plainly: / })).toBeVisible()
    await expect.poll(async () => (await marksOn()).map((mark) => [mark.kind, mark.quote])).toEqual([[marker.id, 'הכלי']])
    await page.screenshot({ path: path.join(OUT, 'mark-kinds-editor-390.png') })
    if (VIDEO) await page.waitForTimeout(1500)

    const unrelated = await api.post(`/api/drafts/${hebrewDraftId}/marks`, {
      headers: adminHeaders(),
      data: { post_id: 'h1', target: 'post', kind: 'note', note: 'Keep the first line unchanged.' }
    })
    expect(unrelated.status(), await unrelated.text()).toBe(201)
    await addMark(2, 'שרשורים', 'note', 'Where is this from? Add the link.')
    await addMark(3, 'אוהב', 'note', 'Which study says so?')
    await clearMarks()

    await page.goto(`${BASE}/settings/markers`)
    await press(page.getByRole('button', { name: 'Scan my marks' }))
    await expect(page.getByText(/^Read \d+ notes of \d+ marks\./)).toBeVisible()
    const usage = page.getByRole('region', { name: 'Marker usage' }).getByRole('listitem').filter({ hasNotText: 'Earlier version', hasText: 'Say it plainly' })
    await expect(usage).toHaveCount(1)
    await expect(usage).toContainText('1 mark')
    const add = page.getByRole('button', { name: 'Add Add a source' })
    await expect(add).toBeVisible()
    await page.screenshot({ path: path.join(OUT, 'mark-kinds-suggest-390.png'), fullPage: !VIDEO })
    await press(add)
    await expect(page.getByRole('button', { name: 'Edit Add a source' })).toBeVisible()
    await expect(add).toHaveCount(0)
    expect((await markers()).find(one => one.label === 'Add a source')).toMatchObject({ targets: ['text'] })
    expect((await markers()).map((one) => [one.label, one.from])).toEqual([['Say it plainly', null], ['Add a source', expect.stringMatching(/^note:/)]])
    expect(await noSidewaysScroll(page)).toBe(true)

    await addMark(1, 'החדש', marker.id)
    await press(page.getByRole('button', { name: 'Remove Say it plainly' }))
    await press(page.getByRole('button', { name: 'Remove marker' }))
    await expect(page.getByRole('button', { name: 'Edit Say it plainly' })).toHaveCount(0)
    const answer = await api.get(`/api/drafts/${hebrewDraftId}/marks`, { headers: adminHeaders() })
    expect((await answer.json()).kinds[marker.id]).toMatchObject({ label: 'Say it plainly', custom: true })
    if (VIDEO) await page.waitForTimeout(1000)
  } finally {
    await clearMarks()
    await context.close()
  }
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const color = (page: Page) => page.getByLabel('Hex colour')
const goToDraft = async (page: Page) => {
  await page.goto(`${BASE}/draft/${hebrewDraftId}`)
  await expect(button(page, 'New marker')).toBeVisible()
}
const selectKind = (page: Page, name: string) => page.getByRole('group', { name: 'Mark colour' }).locator('.ui-swatch__option').filter({ hasText: name }).click()

test('removing a Hebrew word after changing a marker keeps both parts on the original instruction', async ({ browser }) => {
  const { context, page } = await openPage(browser, 390)
  try {
    const data = { label: 'פתיחה', ask: 'אל תשנה את הפתיחה', color: '#7344cc', targets: ['text'] }
    const made = await api.post('/api/mark-kinds', { headers: adminHeaders(), data })
    expect(made.status()).toBe(201)
    const { marker } = await made.json()
    await addMark(1, 'לכולם, היום אני', marker.kind, 'הערה')
    const change = await api.patch(`/api/mark-kinds/${marker.id}`, { headers: adminHeaders(), data: { color: '#ff4172', ask: 'Keep names.' } })
    expect(change.status()).toBe(200)
    await page.addInitScript(() => localStorage.setItem('xt-draft-mode', 'mark'))
    await goToDraft(page)
    await expect(page.locator('mark.mark--custom')).toHaveText('לכולם, היום אני')
    await wordSpan(page, 1, 'היום').tap()
    await button(page, 'Add word before').tap()
    await button(page, 'Add word after').tap()
    await button(page, 'Remove word: היום').tap()
    const fragments = page.locator('mark.mark--custom')
    await expect(fragments).toHaveText(['שלום לכולם', 'אני רוצה'])
    await page.reload()
    await expect(fragments).toHaveText(['שלום לכולם', 'אני רוצה'])
    const marks = await marksOn()
    expect(marks).toHaveLength(2)
    for (const mark of marks) {
      expect(mark).toMatchObject({ kind: marker.kind, note: 'הערה', marker: { ask: data.ask, color: data.color, version: 1 } })
    }
  } finally {
    await context.close()
  }
})

test('create successive colours, change a slot and keep earlier instructions on the original words', async ({ browser }) => {
  const { context, page } = await openPage(browser, 1280)
  try {
    await page.addInitScript(() => localStorage.setItem('xt-draft-mode', 'mark'))
    await goToDraft(page)
    await selectKind(page, 'Make it shorter')
    await wordSpan(page, 1, 'היום').click()
    await expect.poll(async () => (await marksOn()).map(m => m.kind)).toEqual(['shorter'])
    const first = page.locator('.marked-text').first()
    const before = await box(first)
    const tools = page.getByRole('complementary')
    const besideText = async (title: string) => {
      await expect(tools).toHaveCount(1)
      await expect(tools).toHaveAccessibleName(title)
      const panel = await box(tools)
      expect(panel.x >= before.x + before.width || panel.x + panel.width <= before.x).toBe(true)
      expect(await box(first)).toEqual(before)
    }
    await button(page, 'Review 1 mark').click()
    await besideText('Review marks')
    await button(page, 'New marker').click()
    await besideText('New marker')
    await button(page, 'Cancel').click()
    await besideText('Review marks')
    await button(page, 'Draft actions').click()
    await besideText('Draft actions')
    await button(page, 'Back to thread').click()
    await expect(tools).toHaveCount(0)
    expect(await box(first)).toEqual(before)
    await button(page, 'Go to post 3').click()
    await expect(page.locator('.mark-view__post').nth(2)).toBeFocused()
    await page.goto(`${BASE}/settings/markers`)
    const create = button(page, 'New marker')
    for (const [label, seed] of [['Source', '#0891b2'], ['Keep quotes', '#904eea'], ['Spelling', '#f05254']]) {
      await create.click()
      await expect(color(page)).toHaveValue(seed)
      await page.getByLabel('Name', { exact: true }).fill(label)
      await page.getByLabel('What the AI should do').fill(label + ' only')
      await button(page, 'Add marker').click()
      await expect(button(page, 'Edit ' + label)).toBeVisible()
    }
    await create.click()
    const extra = await color(page).inputValue()
    expect(['#eab308', '#3478ef', '#16a34a', '#f97316', '#db2777', '#0891b2', '#904eea', '#f05254']).not.toContain(extra)
    await button(page, 'Next unused').click()
    await expect(color(page)).not.toHaveValue(extra)
    await button(page, 'Cancel').click()

    await button(page, 'Edit Make it shorter').click()
    await expect(color(page)).toHaveValue('#16a34a')
    await page.getByLabel('Name', { exact: true }).fill('Cut repetition')
    await page.getByLabel('What the AI should do').fill('Keep the examples and numbers.')
    await color(page).fill('#3478EF')
    await expect(page.getByText('Used by Rephrase like me')).toBeVisible()
    await color(page).fill('#Ff4172')
    await button(page, 'Save marker').click()
    await expect(button(page, 'Edit Cut repetition')).toBeVisible()
    await goToDraft(page)
    const swatches = page.getByRole('group', { name: 'Mark colour' }).getByRole('radio')
    await expect(swatches).toHaveCount(8)
    await expect(swatches.nth(2)).toHaveAccessibleName('Cut repetition')
    await selectKind(page, 'Cut repetition')
    await wordSpan(page, 2, 'שרשורים').click()
    await expect.poll(async () => (await marksOn()).length).toBe(2)
    await page.goto(`${BASE}/settings/markers`)
    await button(page, 'Restore default · Make it shorter').click()
    await expect(button(page, 'Edit Make it shorter')).toBeVisible()
    await goToDraft(page)
    await selectKind(page, 'Make it shorter')
    await wordSpan(page, 3, 'אוהב').click()
    await expect.poll(async () => (await marksOn()).length).toBe(3)
    await page.reload()
    const applied = page.locator('mark.mark--custom')
    await expect(applied).toHaveText('שרשורים')
    expect(await applied.evaluate(node => getComputedStyle(node).getPropertyValue('--marker-seed'))).toBe('#ff4172')
    await expect(page.locator('mark.mark--shorter')).toHaveCount(2)
    await expect(button(page, 'Cut repetition: שרשורים')).toBeVisible()
  } finally {
    await context.close()
  }
})

test('turn a Hebrew note into a marker on a phone, cancel without moving the text and recover a lost save response', async ({ browser }) => {
  const { context, page } = await openPage(browser, 390)
  try {
    await page.addInitScript(() => {
      localStorage.setItem('xt-draft-mode', 'mark')
      localStorage.setItem('xt-theme', 'dark')
    })
    await goToDraft(page)
    const word = wordSpan(page, 1, 'החדש')
    await page.setViewportSize({ width: 390, height: 664 })
    const position = await box(word)
    await button(page, 'New marker').tap()
    const picker = page.getByRole('complementary', { name: 'New marker' })
    await expect(picker).toBeFocused()
    expect((await box(picker)).y).toBeGreaterThanOrEqual(position.y + position.height)
    await expect(page.getByLabel('Name', { exact: true })).toBeInViewport({ ratio: 1 })
    await expect(page.getByLabel('Custom colour')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'Next unused')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'Cancel')).toBeInViewport({ ratio: 1 })
    await button(page, 'Cancel').tap()
    expect(await box(word)).toEqual(position)
    await page.setViewportSize({ width: 390, height: 844 })
    await selectKind(page, 'My note')
    await word.tap()
    const note = 'לשמור על השורה הראשונה.'
    await page.getByLabel('Note', { exact: true }).fill(note)
    const before = await box(word)
    await button(page, 'Save note as marker').tap()
    await expect(page.getByLabel('What the AI should do')).toHaveValue(note)
    await expect(page.getByRole('complementary', { name: 'New marker' })).toBeFocused()
    await button(page, 'Cancel').tap()
    await expect(button(page, 'Save note as marker')).toBeFocused()
    await expect(page.getByLabel('Note', { exact: true })).toHaveValue(note)
    expect(Math.abs((await box(word)).y - before.y)).toBeLessThanOrEqual(1)
    await button(page, 'Save note as marker').tap()
    await page.getByLabel('Name', { exact: true }).fill('פתיחה')
    const form = await picker.elementHandle()
    await button(page, 'Done').tap()
    await expect(picker).toBeVisible()
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('פתיחה')
    await button(page, 'Mark words').tap()
    expect(await picker.evaluate((node, previous) => node === previous, form)).toBe(true)
    await expect(page.getByLabel('What the AI should do')).toHaveValue(note)
    await page.getByRole('slider', { name: 'Hue' }).press('ArrowRight')
    await button(page, 'Next unused').tap()
    await color(page).fill('FF4172')
    await expect(page.getByLabel('Custom colour')).toHaveValue('#ff4172')
    expect(await noSidewaysScroll(page)).toBe(true)
    await page.screenshot({ path: path.join(OUT, 'quick-marker-390-dark.png') })
    await page.route('**/api/mark-kinds', async route => {
      if (route.request().method() !== 'POST') return route.continue()
      const result = await route.fetch({ headers: { ...route.request().headers(), ...adminHeaders() } })
      expect(result.ok()).toBeTruthy()
      await route.abort('failed')
    }, { times: 1 })
    await page.route('**/api/drafts/*/marks', async route => {
      if (route.request().method() !== 'POST') return route.continue()
      const result = await route.fetch({ headers: { ...route.request().headers(), ...adminHeaders() } })
      expect(result.ok()).toBeTruthy()
      await route.abort('failed')
    }, { times: 1 })
    await button(page, 'Add marker').tap()
    await expect(button(page, 'Retry save')).toBeVisible()
    await expect(page.getByLabel('Name', { exact: true })).toBeDisabled()
    await button(page, 'Retry save').tap()
    await button(page, 'Retry applying marker').tap()
    await expect(page.locator('mark.mark--custom')).toHaveText('החדש')
    const active = page.getByRole('radio', { name: 'פתיחה' })
    await expect(active).toBeChecked()
    const sample = active.locator('..')
    await expect(sample).toBeInViewport({ ratio: 1 })
    await page.setViewportSize({ width: 320, height: 664 })
    await expect(sample).toBeInViewport({ ratio: 1 })
    expect((await markers()).map(m => m.label)).toEqual(['פתיחה'])
    expect(await marksOn()).toHaveLength(1)
    expect(await noSidewaysScroll(page)).toBe(true)
  } finally {
    await context.close()
  }
})

test('save a request as a marker on the image, embed and whole post without creating an extra note', async ({ browser }) => {
  const image = 'https://images.example.test/map.png'
  const embed = 'https://x.com/writer/status/1234567890'
  const posts = [{ id: 'm1', text: 'ביום הראשון', images: [image], embeddedTweet: embed }]
  const answer = await api.post('/api/drafts', { headers: adminHeaders(), data: { title: 'Quick additions', posts } })
  expect(answer.ok()).toBeTruthy()
  const id = (await answer.json()).draft.id
  const { context, page } = await openPage(browser, 320)
  try {
    await context.route('https://images.example.test/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"/>' }))
    await context.route('https://platform.twitter.com/**', route => route.abort())
    await page.addInitScript(() => localStorage.setItem('xt-draft-mode', 'mark'))
    await page.goto(`${BASE}/draft/${id}`)
    const targets = [
      ['image 1 of post 1', 'Crop margins', 'image', image],
      ['embedded post of post 1', 'Verify quote', 'embed', embed],
      ['post 1', 'Keep numbers', 'post', '']
    ]
    for (const [name, label, target, quote] of targets) {
      const text = label + ' in this draft.'
      const add = button(page, 'New marker for ' + name)
      await expect(add).toBeVisible()
      await button(page, 'Note on ' + name).tap()
      const field = page.getByLabel('Note on ' + name, { exact: true }).filter({ visible: true })
      await field.fill(text)
      await add.tap()
      await expect(page.getByLabel('What the AI should do')).toHaveValue(text)
      await page.getByLabel('Name', { exact: true }).fill(label)
      expect(await noSidewaysScroll(page)).toBe(true)
      await button(page, 'Add marker').tap()
      await expect(button(page, label + ' on ' + name)).toHaveAttribute('aria-pressed', 'true')
      const marker = (await markers()).find(item => item.label === label)
      expect(marker).toMatchObject({ ask: text, targets: [target] })
      expect(await marksOn(id)).toContainEqual(expect.objectContaining({ target, quote, kind: marker?.id, note: '' }))
    }
    expect(await marksOn(id)).toHaveLength(3)
    await page.reload()
    for (const [name, label] of targets) await expect(button(page, label + ' on ' + name)).toHaveAttribute('aria-pressed', 'true')
    expect(await noSidewaysScroll(page)).toBe(true)
  } finally {
    await context.close()
  }
})

test('repurpose My note, keep a keyboard path for a free note and restore the slot', async ({ browser }) => {
  const { context, page } = await openPage(browser, 768)
  try {
    await page.addInitScript(() => localStorage.setItem('xt-draft-mode', 'mark'))
    await page.goto(`${BASE}/settings/markers`)
    await button(page, 'Edit My note').press('Enter')
    await page.getByLabel('Name', { exact: true }).fill('Keep units')
    await page.getByLabel('What the AI should do').fill('Do not convert measurements.')
    await color(page).fill('#ff')
    await expect(button(page, 'Save marker')).toHaveAttribute('aria-disabled', 'true')
    await color(page).fill('#000000')
    await button(page, 'Save marker').press('Enter')
    await expect(button(page, 'Edit Keep units')).toBeVisible()
    await goToDraft(page)
    const swatches = page.getByRole('group', { name: 'Mark colour' }).getByRole('radio')
    await expect(swatches).toHaveCount(5)
    await expect(swatches.last()).toHaveAccessibleName('Keep units')
    await button(page, 'Free note').press('Enter')
    await wordSpan(page, 2, 'עוזר').click()
    const note = 'אל תשנו את הכותרת'
    await page.getByLabel('Note', { exact: true }).fill(note)
    await button(page, 'Save').press('Enter')
    await expect.poll(async () => (await marksOn()).map(m => [m.kind, m.note])).toEqual([['note', note]])
    await page.goto(`${BASE}/settings/markers`)
    await button(page, 'Restore default · My note').press('Enter')
    await expect(button(page, 'Edit My note')).toBeVisible()
    await goToDraft(page)
    await expect(swatches.last()).toHaveAccessibleName('My note')
    await expect(button(page, 'Free note')).toHaveCount(0)
    await expect(page.getByText(note, { exact: true })).toBeVisible()
  } finally {
    await context.close()
  }
})
