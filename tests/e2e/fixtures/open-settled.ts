// Opens a page and waits until it has loaded and the network has been quiet for QUIET_MS. Playwright's own
// `networkidle` waits a fixed 500 ms after the last request, which was a third of each UI audit test (#576).
import type { Page } from '@playwright/test'

const QUIET_MS = 100

export async function openSettled(page: Page, url: string) {
  let inFlight = 0
  let lastChange = Date.now()
  const change = (by: number) => () => {
    inFlight += by
    lastChange = Date.now()
  }
  const started = change(1)
  const ended = change(-1)
  page.on('request', started)
  page.on('requestfinished', ended)
  page.on('requestfailed', ended)
  try {
    await page.goto(url)
    const deadline = Date.now() + 30_000
    while (inFlight > 0 || Date.now() - lastChange < QUIET_MS) {
      if (Date.now() > deadline) throw new Error(`${url}: ${inFlight} requests still open after 30 s`)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  } finally {
    page.off('request', started)
    page.off('requestfinished', ended)
    page.off('requestfailed', ended)
  }
}
