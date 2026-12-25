import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import WritingRulesPage from '../../../src/pages/WritingRulesPage.jsx'
import { writingRulesApi } from '../../../src/utils/api'
import { defaultRules } from '../../../src/utils/writingRules/defaults.js'
import { presetsOf } from '../../../src/utils/writingRules/format.js'
import { forgetForm } from '../../../src/utils/writingRules/unsaved.js'
import { ViewAsContext } from '../../../src/utils/viewAs'
import { ConfirmProvider } from '../../../src/ui/Dialog.jsx'
import { ToastProvider } from '../../../src/ui/Toast.jsx'

// The page of the writing rules (#1053) for its test files, which mock src/utils/api and src/utils/draftCache themselves.
export const OWN = {
  id: '6bcbb6cc-2887-405f-ba0a-8e4f13b0b9c8', default_key: null, title: 'בלי הייפ', description: '', enabled: true, category: 'הכללים שלי', scope: 'post',
  check_type: 'deterministic', severity: 'error', config: { matcher: 'banned_words', words: ['מהפכני', 'game changer'], match: 'word', hebrew_prefixes: true },
  examples: [{ expect: 'fail', posts: ['זה מהפכני'] }], version: 4, changed: false
}
export const rules = () => [...defaultRules().map((rule) => ({ ...rule, changed: rule.default_key === 'voice' })), OWN]
/** What the list of the API answers for these rules. `kept`: the stored presets, for one with no rule or a default one with a name. */
export const listed = (all = rules(), { judge = false, kept = [] } = {}) => ({ rules: all, presets: presetsOf(all, kept).map(({ name, rules: count, default: main }) => ({ name, rules: count, ...(main ? { default: true } : {}) })), judge_on: judge })
export const failure = (status, message) => Object.assign(new Error(message), { status })

export function open(path = '/settings/rules', viewAs = null) {
  render(
    <ViewAsContext.Provider value={viewAs}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <ConfirmProvider>
            <Routes>
              <Route path="/settings/rules" element={<WritingRulesPage />} />
              <Route path="/settings/rules/preset" element={<WritingRulesPage presets />} />
              <Route path="/settings/rules/preset/:preset" element={<WritingRulesPage presets />} />
              <Route path="/settings/rules/:id" element={<WritingRulesPage />} />
            </Routes>
          </ConfirmProvider>
        </MemoryRouter>
      </ToastProvider>
    </ViewAsContext.Provider>
  )
  return userEvent.setup()
}
export const save = (user) => user.click(screen.getByRole('button', { name: 'Save rule' }))
export const listShows = () => screen.findByRole('heading', { name: 'Writing rules', level: 1 })

export function reset() {
  vi.clearAllMocks()
  forgetForm()
  writingRulesApi.list.mockImplementation(async () => listed())
  writingRulesApi.save.mockImplementation(async ({ id = 'made', version }) => ({ saved: [{ id, version: (version ?? 4) + 1 }] }))
  writingRulesApi.remove.mockResolvedValue({ saved: [], deleted: [OWN.id], reset: [] })
}
