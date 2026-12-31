import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import AdminFlagsPage from '../../src/pages/admin/AdminFlagsPage.jsx'
import { ToastProvider } from '../../src/ui/Toast'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

const offOn = ['Off', 'On']
const expected = [
  ['look', 'Look', expect.stringMatching(/^Colours, corner radius, shadows and motion/), ['Purple', 'Rare UI'], 'column'],
  ['components', 'Components', expect.stringMatching(/^The real Rare UI components/), ['Plain components', 'Rare UI components'], 'column'],
  ['share_views', 'Share view log', 'Meaning of share_views', offOn, 'row'],
  ['encryption', 'Old drafts', 'Meaning of encryption', ['Keep a copy and check it (default)', 'Skip my old drafts', 'Delete the plain copy'], 'column'],
  ['header', 'Top bar', 'Where the menu button sits on signed-in pages. The audience says who gets the choice; everyone else has the menu on the right.', ['Menu on the right', 'Menu on the left'], 'column'],
  ['marks', 'Marks', 'Mark mode in the editor: tap words to mark what an AI app should fix.', offOn, 'row'],
  ['mark_brush', 'Mark brush', 'Mark mode: swipe across words to mark them, and remove one word from a mark.', offOn, 'row'],
  ['mark_media', 'Mark media', 'Mark mode: mark images and embedded posts, and ask the AI for media or a diagram. Edit mode: ask the AI for a GIF.', offOn, 'row'],
  ['mark_kinds', 'Markers', 'Markers of your own next to the fixed mark kinds, and markers suggested from the notes of past marks.', offOn, 'row'],
  ['mark_hooks', 'Go in Mark mode', 'Save Grok Bots and send selected marks to one bot. Requires Marks.', offOn, 'row'],
  ['slim_header', 'Slim editor header', 'A shorter top bar in the editor, so more of the thread fits on a phone.', offOn, 'row'],
  ['writing_rules', 'Writing rules', 'Each account keeps its own list of rules, under Writing rules in the menu. In the editor, Check rules checks a draft against it.', offOn, 'row'],
  ['mcp_write_card', 'MCP write card', 'AI apps show a card after each save, or one card at the end, from get_draft.', ['One card, at the end', 'A card after each save'], 'column']
]

// Reads the page by element: role queries over 13 sections are slow, and test files have a time limit.
it('shows every flag in order, each with its words, its choices and their layout', async () => {
  const flags = expected.map(([name]) => ({ name, value: 'off', audience: 'admin', values: ['shadow', 'no', 'yes'], default: 'off', meaning: `Meaning of ${name}` }))
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ flags }) })))
  const { container } = render(<ToastProvider><AdminFlagsPage /></ToastProvider>)
  await waitFor(() => expect(screen.getByText('Meaning of share_views')).toBeInTheDocument())
  const shown = [...container.querySelectorAll('section')].map((section) => {
    const group = section.querySelector('fieldset')
    return [
      section.querySelector('h2').textContent,
      group.querySelector('legend').textContent,
      section.querySelector('.ui-section__description').textContent,
      [...group.querySelectorAll('label')].map((label) => label.textContent),
      group.className
    ]
  })
  expect(shown).toEqual(expected.map(([, title, words, choices, layout]) => [title, title, words, choices, `ui-segmented ui-segmented--${layout}`]))
})
