import { expect, test } from '@playwright/test'
import { botApi } from './fixtures/mark-bot-api.mjs'
import { BASE, noSidewaysScroll } from './draft-marks-kit'

test.use({ serviceWorkers: 'block' })

for (const width of [390, 1280]) {
  for (const theme of ['light', 'dark']) {
    test.describe(`Mark Go at ${width}px in ${theme}`, () => {
      const touch = width < 768
      test.use({ viewport: { width, height: 844 }, hasTouch: touch })
      test('send one mark to another bot, then all remaining marks to the default', async ({ page }) => {
        const api = await botApi(page, { weakEtag: theme === 'dark' })
        const endpoint = 'https://api2.cursor.sh/automations/webhook/'
        const button = (name: string) => page.getByRole('button', { name, exact: true })
        const go = button('Go')
        const picker = page.getByRole('combobox', { name: 'Bot for this send' })
        const send = async () => {
          if (touch) await go.tap()
          else await go.press('Enter')
        }
        try {
          await page.addInitScript(theme => {
            localStorage.setItem('xt-theme', theme)
            localStorage.setItem('xt-draft-mode', 'mark')
          }, theme)
          await page.goto(BASE + '/settings/bot-hooks')
          for (const label of ['Editor', 'Copy']) {
            await button('New bot').click()
            await page.getByLabel('Bot label').fill(label)
            await page.getByLabel('Webhook URL').fill(endpoint + label)
            await page.getByLabel('Sender key').fill('fake-key-' + label)
            await button('Add bot').click()
            await expect(button('Edit ' + label)).toBeVisible()
          }
          expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('fake-key-')
          const text = (touch === (theme === 'dark')) ? 'שלום עולם' : 'Hello world'
          const posts = [{ id: 'p1', text, images: [], embeddedTweet: null }]
          const { draft } = await api.post('/drafts', { title: 'Bot review', posts })
          const id = draft.id
          const mark = async data => (await api.post('/drafts/' + id + '/marks', { post_id: 'p1', ...data })).mark.id
          const voice = await mark({ kind: 'voice', start: 0, end: text.indexOf(' '), quote: text.split(' ')[0] })
          const diagram = await mark({ target: 'post', kind: 'diagram' })
          const length = await mark({ target: 'post', kind: 'post_length', note: 'Add five characters' })
          await page.goto(BASE + '/draft/' + id)
          await expect(go).toBeEnabled()
          await expect(picker.locator('option:checked')).toHaveText('Editor')
          await picker.selectOption({ label: 'Copy' })
          const word = page.locator('.marked-text').first()
          const y = () => word.evaluate(el => el.getBoundingClientRect().top)
          const initial = await y()
          await button('Review 3 marks').click()
          await page.getByRole('checkbox', { name: /Send Rephrase like me/ }).uncheck()
          await page.getByRole('checkbox', { name: /Send Make a diagram/ }).uncheck()
          await button('Back to thread').first().click()
          await expect(page.getByText('1 selected')).toBeVisible()
          expect(Math.abs(await y() - initial)).toBeLessThanOrEqual(1)
          await send()
          await expect(page.getByText('Sent to Copy', { exact: true })).toBeVisible()
          expect(Math.abs(await y() - initial)).toBeLessThanOrEqual(1)
          if (!touch) await expect(go).toBeFocused()
          expect(await noSidewaysScroll(page)).toBe(true)
          expect(api.calls).toEqual([{ url: endpoint + 'Copy', payload: { draft_id: id, bot_label: 'Copy', version: draft.version, mark_ids: [length], marks: [expect.stringMatching(length + '@')] } }])
          const read = () => api.tool('get_draft', { id })
          const initialDraft = await read()
          expect(initialDraft.draft.version).toBe(api.calls[0].payload.version)
          expect(initialDraft.marks).toHaveLength(3)
          await api.tool('update_post', { id, version: draft.version, post_id: 'p1', text: text + ' more', resolve_marks: api.calls[0].payload.marks })
          const edited = await read()
          expect(edited.draft.posts[0].text).toBe(text + ' more')
          const remaining = [voice, diagram].sort()
          expect(edited.marks.map(item => item.id).sort()).toEqual(remaining)
          await page.reload()
          await expect(button('Review 2 marks')).toBeVisible()
          await send()
          await expect(page.getByText('Sent to Editor', { exact: true })).toBeVisible()
          expect(api.calls).toHaveLength(2)
          expect(api.calls[1]).toEqual({ url: endpoint + 'Editor', payload: { draft_id: id, bot_label: 'Editor', version: edited.draft.version, mark_ids: remaining, marks: remaining.map(item => expect.stringMatching(item + '@')) } })
          await page.goto(BASE + '/settings/bot-hooks')
          await button('Delete Editor').click()
          await button('Delete bot').click()
          await expect(button('Edit Editor')).toHaveCount(0)
          await expect(button('Edit Copy')).toBeVisible()
          await page.goto(BASE + '/draft/' + id)
          await expect(picker.locator('option:checked')).toHaveText('Choose a bot')
          await expect(go).toBeDisabled()
          await picker.selectOption({ label: 'Copy' })
          await expect(go).toBeEnabled()
          expect(api.calls).toHaveLength(2)
        } finally {
          await api.close()
        }
      })
    })
  }
}

for (const readFirst of [true, false]) {
  test(`a request changed ${readFirst ? 'after' : 'before'} the bot reads it stays open with the new words`, async ({ page }) => {
    const api = await botApi(page)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    try {
      await page.addInitScript(() => localStorage.setItem('xt-draft-mode', 'mark'))
      await page.goto(BASE + '/settings/bot-hooks')
      await button('New bot').click()
      await page.getByLabel('Bot label').fill('Editor')
      await page.getByLabel('Webhook URL').fill('https://api2.cursor.sh/automations/webhook/Editor')
      await page.getByLabel('Sender key').fill('fake-key')
      await button('Add bot').click()
      await expect(button('Edit Editor')).toBeVisible()
      const { draft } = await api.post('/drafts', { title: 'Changed request', posts: [{ id: 'p1', text: 'Hello world', images: [], embeddedTweet: null }] })
      const mark = async note => (await api.post('/drafts/' + draft.id + '/marks', { post_id: 'p1', target: 'post', kind: 'note', note })).mark.id
      const a = await mark('Old words')
      const b = await mark('Leave me')
      await page.goto(BASE + '/draft/' + draft.id)
      await expect(button('Go')).toBeEnabled()
      await button('Review 2 marks').click()
      await page.getByRole('checkbox', { name: /Leave me/ }).uncheck()
      await button('Back to thread').first().click()
      await button('Go').click()
      await expect(page.getByText('Sent to Editor', { exact: true })).toBeVisible()
      const { payload } = api.calls[0]
      expect(payload.mark_ids).toEqual([a])
      const read = () => api.tool('get_draft', { id: draft.id })
      if (readFirst) expect((await read()).marks.map(item => item.id + '@' + item.revision)).toContain(payload.marks[0])
      await api.patch('/drafts/' + draft.id + '/marks/' + a, { note: 'New words' })
      expect((await read()).draft.version).toBe(payload.version)
      const answer = await api.tool('update_post', { id: draft.id, version: payload.version, post_id: 'p1', text: 'Hello there', resolve_marks: payload.marks })
      expect(answer.draft.version).toBe(payload.version + 1)
      const after = await read()
      expect(after.draft.posts[0].text).toBe('Hello there')
      expect(after.marks.map(item => [item.id, item.note]).sort()).toEqual([[a, 'New words'], [b, 'Leave me']].sort())
      await page.reload()
      await expect(button('Review 2 marks')).toBeVisible()
    } finally {
      await api.close()
    }
  })
}
