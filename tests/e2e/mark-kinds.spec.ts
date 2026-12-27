// Markers of one's own and "Suggest markers" (docs/plans/mark-kinds.md Task 1, #1148), against the local API (with `--fake-jev`, which answers
// yes to every question) and the built app. Flags (with `mark_kinds`), sign-in and the turn this file takes with the other mark files:
// draft-marks-kit.ts. XT_VIDEO=1 records the run into test-results/draft-marks/video.

import { expect, test, type Browser, type Locator } from '@playwright/test'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { addMark, adminCookie, adminHeaders, api, BASE, clearMarks, hebrewDraftId, marksOn, noSidewaysScroll, OUT, useMarks, wordSpan, writesFromAppOrigin } from './draft-marks-kit'

useMarks(['mark_kinds'])

const VIDEO = process.env.XT_VIDEO === '1'
const POINTER = '/exec-daemon/cursor-pointer.js'
type Marker = { id: string; label: string; from: string | null }

async function markers(): Promise<Marker[]> {
  const answer = await api.get('/api/mark-kinds', { headers: adminHeaders() })
  expect(answer.ok(), await answer.text()).toBeTruthy()
  return (await answer.json()).markers as Marker[]
}

// Every dev admin is one account, so the markers of an earlier run are removed first.
test.beforeAll(async () => {
  for (const marker of await markers()) {
    const removed = await api.delete(`/api/mark-kinds/${marker.id}`, { headers: adminHeaders() })
    expect(removed.ok(), await removed.text()).toBeTruthy()
  }
  await clearMarks()
})

async function openPage(browser: Browser, width: number) {
  const size = { width, height: 844 }
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, serviceWorkers: 'block', ...(VIDEO ? { recordVideo: { dir: path.join(OUT, 'video'), size } } : {}) })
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
    await page.getByLabel('Name').fill('Say it plainly')
    await page.getByLabel('What the AI should do').fill('Use everyday words a reader already knows.')
    await press(page.getByRole('button', { name: 'Add marker' }))
    await expect(page.getByRole('button', { name: 'Edit Say it plainly' })).toBeVisible()
    expect(await noSidewaysScroll(page)).toBe(true)
    const [marker] = await markers()
    expect(marker).toMatchObject({ label: 'Say it plainly', from: null })

    // Mark mode offers it after the five colours; a tap marks a word with it.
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

    // Two marks with notes, cleared as fixed, are kept for the scan.
    await addMark(2, 'שרשורים', 'note', 'Where is this from? Add the link.')
    await addMark(3, 'אוהב', 'note', 'Which study says so?')
    await clearMarks()

    await page.goto(`${BASE}/settings/markers`)
    await press(page.getByRole('button', { name: 'Scan my marks' }))
    await expect(page.getByText(/^Read \d+ notes of \d+ marks\./)).toBeVisible()
    await expect(page.getByText(/^Marks you used most: /)).toBeVisible()
    const add = page.getByRole('button', { name: 'Add Add a source' })
    await expect(add).toBeVisible()
    // A full-page screenshot resizes the page for a moment, which a recording shows.
    await page.screenshot({ path: path.join(OUT, 'mark-kinds-suggest-390.png'), fullPage: !VIDEO })
    await press(add)
    await expect(page.getByRole('button', { name: 'Edit Add a source' })).toBeVisible()
    await expect(add).toHaveCount(0)
    expect((await markers()).map((one) => [one.label, one.from])).toEqual([['Say it plainly', null], ['Add a source', 'source']])
    expect(await noSidewaysScroll(page)).toBe(true)

    // Removing a marker keeps its words on the marks made with it.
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
