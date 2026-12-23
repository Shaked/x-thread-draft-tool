// Legal pages (#853): /privacy and /terms are static HTML (#845), so the UI audit's ui- checks do not apply to them.
// They get the same public-page checks instead: axe (WCAG 2.2 AA, no serious or critical issue; this includes the text contrast
// rule), no sideways scroll and 44 x 44 targets at 390 px, in light and dark. Both spellings (with and without the trailing
// slash) must open the same page. No person, no sign-in. Helpers come from ui-audit-cases.ts.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Browser } from '@playwright/test'
import { AXE_TAGS, smallTargets } from './ui-audit-cases'
import { openSettled } from './fixtures/open-settled'

const BASE = process.env.XT_BASE_URL ?? 'http://localhost:4173'

// The heading each page shows (public/privacy.html, public/terms.html).
const PAGES = [
  { path: '/privacy', heading: 'Privacy Policy — X Thread Draft Tool' },
  { path: '/terms', heading: 'Terms of Service — X Thread Draft Tool' }
]
const SPELLINGS = ['/privacy', '/privacy/', '/terms', '/terms/']
const THEMES = ['light', 'dark'] as const

// The pages follow the operating system's colour scheme (prefers-color-scheme), so the theme is set on the context.
async function openLegal(browser: Browser, pagePath: string, width: number, theme: (typeof THEMES)[number]) {
  const phone = width < 800
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 800 },
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: 'reduce',
    colorScheme: theme,
    serviceWorkers: 'block'
  })
  const page = await context.newPage()
  await openSettled(page, `${BASE}${pagePath}`)
  return { context, page }
}

test.describe('Legal pages (#853)', () => {
  test.setTimeout(120_000)

  for (const spelling of SPELLINGS) {
    test(`${spelling} opens the static legal page, not the app`, async ({ browser }) => {
      const pageInfo = PAGES.find((entry) => spelling.startsWith(entry.path))!
      const { context, page } = await openLegal(browser, spelling, 1280, 'light')
      try {
        await expect(page.getByRole('heading', { level: 1, name: pageInfo.heading })).toBeVisible()
        expect(await page.locator('#root').count(), 'the app shell').toBe(0)
      } finally {
        await context.close()
      }
    })
  }

  for (const pageInfo of PAGES) {
    for (const theme of THEMES) {
      test(`${pageInfo.path} at 390 px, ${theme}: axe, no sideways scroll, 44 x 44 targets`, async ({ browser }) => {
        const { context, page } = await openLegal(browser, pageInfo.path, 390, theme)
        try {
          await expect(page.getByRole('heading', { level: 1, name: pageInfo.heading })).toBeVisible()

          // No horizontal scroll (scrollWidth <= innerWidth), as the UI audit checks it.
          const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }))
          expect(widths.scroll, 'horizontal scroll').toBeLessThanOrEqual(widths.inner)

          // Guard: the target check must see links, or a green run would prove nothing.
          expect(await page.locator('a').count(), 'links on the page').toBeGreaterThan(0)
          expect(await smallTargets(page), 'targets under 44 x 44').toEqual([])

          const axe = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()
          const serious = axe.violations
            .filter((v) => v.impact === 'serious' || v.impact === 'critical')
            .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`)
          expect(axe.passes.length, 'axe rules that passed').toBeGreaterThan(0)
          // Guard: the text contrast rule ran and passed (it is part of the serious check above).
          expect(axe.passes.map((rule) => rule.id), 'text contrast rule ran').toContain('color-contrast')
          expect(serious, 'axe serious or critical').toEqual([])
        } finally {
          await context.close()
        }
      })
    }
  }
})
