import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import WritingRulesPage from '../../src/pages/WritingRulesPage.jsx'
import { writingRulesApi } from '../../src/utils/api'
import { defaultRules } from '../../src/utils/writingRules/defaults.js'
import { forgetForm, keepForm, keptForm, raiseKeptVersion } from '../../src/utils/writingRules/unsaved.js'
import { ViewAsContext } from '../../src/utils/viewAs'
import { ConfirmProvider } from '../../src/ui/Dialog.jsx'
import { ToastProvider } from '../../src/ui/Toast.jsx'

// The writing rules pages (#1053 Task 6), by role and text.
vi.mock('../../src/utils/api', () => ({
  writingRulesApi: { list: vi.fn(), save: vi.fn(), remove: vi.fn(), test: vi.fn() },
  authApi: { logout: vi.fn() }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

const OWN = {
  id: '6bcbb6cc-2887-405f-ba0a-8e4f13b0b9c8', default_key: null, title: 'בלי הייפ', description: '', enabled: true, category: 'הכללים שלי', scope: 'post',
  check_type: 'deterministic', severity: 'error', config: { matcher: 'banned_words', words: ['מהפכני', 'game changer'], match: 'word', hebrew_prefixes: true },
  examples: [{ expect: 'fail', posts: ['זה מהפכני'] }], version: 4, changed: false
}
const rules = () => [...defaultRules().map((rule) => ({ ...rule, changed: rule.default_key === 'voice' })), OWN]
const failure = (status, message) => Object.assign(new Error(message), { status })

function open(path = '/settings/rules', viewAs = null) {
  render(
    <ViewAsContext.Provider value={viewAs}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <ConfirmProvider>
            <Routes>
              <Route path="/settings/rules" element={<WritingRulesPage />} />
              <Route path="/settings/rules/:id" element={<WritingRulesPage />} />
            </Routes>
          </ConfirmProvider>
        </MemoryRouter>
      </ToastProvider>
    </ViewAsContext.Provider>
  )
  return userEvent.setup()
}
const save = (user) => user.click(screen.getByRole('button', { name: 'Save rule' }))
const listShows = () => screen.findByRole('heading', { name: 'Writing rules', level: 1 })

beforeEach(() => {
  vi.clearAllMocks()
  forgetForm()
  writingRulesApi.list.mockImplementation(async () => ({ rules: rules(), judge_on: false }))
  writingRulesApi.save.mockImplementation(async ({ id = 'made', version }) => ({ saved: [{ id, version: (version ?? 4) + 1 }] }))
  writingRulesApi.remove.mockResolvedValue({ saved: [], deleted: [OWN.id], reset: [] })
})
afterEach(cleanup)

describe('the list of rules', () => {
  it('groups the rules by category, the own category last, and links each to its form', async () => {
    open()
    const own = await screen.findByRole('region', { name: 'הכללים שלי' })
    expect(within(own).getByRole('link', { name: 'בלי הייפ' })).toHaveAttribute('href', `/settings/rules/${OWN.id}`)
    expect(own).toHaveTextContent('Checked by the appEvery postError')
    expect(within(screen.getByRole('region', { name: 'Voice' })).getByText('Checked by an AI')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent)).toEqual(['Formatting', 'Structure', 'Voice', 'Sources and media', 'Workflow', 'הכללים שלי'])
    expect(screen.getByRole('link', { name: 'New rule' })).toHaveAttribute('href', '/settings/rules/new')
  })

  it('turns a rule off at once, and back on when the save fails', async () => {
    const user = open()
    const button = await screen.findByRole('switch', { name: 'Use rule: בלי הייפ' })
    await user.click(button)
    expect(writingRulesApi.save).toHaveBeenCalledWith({ id: OWN.id, enabled: false })
    await waitFor(() => expect(button).toHaveAttribute('aria-checked', 'false'))
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'))
    expect(button).toHaveFocus()
    writingRulesApi.save.mockRejectedValue(failure(500, 'no'))
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not turn the rule on.')
    expect(button).toHaveAttribute('aria-checked', 'false')
  })

  it('tests the rules that the app checks, and shows the counts and the wrong examples', async () => {
    const user = open()
    const button = await screen.findByRole('button', { name: 'Test rules' })
    writingRulesApi.test.mockRejectedValueOnce(failure(500, 'no'))
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not test the rules. Try again.')

    const examples = [{ expect: 'fail', result: 'fail' }, { expect: 'fail', result: 'pass' }, { expect: 'pass', result: 'pass' }].map((one, i) => ({ example_index: i, ...one }))
    writingRulesApi.test.mockResolvedValue({ [OWN.id]: { rule_id: OWN.id, score: { caught: 1, missed: 1, passed: 1, false_alarms: 0, unscored: 0 }, examples } })
    await user.click(button)
    const own = screen.getByRole('region', { name: 'הכללים שלי' })
    expect(await within(own).findByText('Test failed')).toBeInTheDocument()
    expect(own).toHaveTextContent('Caught 1 of 2Passed 1 of 1Wrong on example 2')
    const byApp = rules().filter((rule) => rule.check_type === 'deterministic')
    expect(writingRulesApi.test).toHaveBeenLastCalledWith(byApp.map((rule) => rule.id), undefined)
    expect(screen.getByText(`1 rule failed. ${rules().length - byApp.length} rules checked by an AI: not tested here.`)).toBeInTheDocument()
  })

  it('asks Jev about the rules for an AI when the server can, and keeps the results of the app when Jev does not answer', async () => {
    writingRulesApi.list.mockResolvedValue({ rules: rules(), judge_on: true })
    const result = (id, judge, said) => ({ [id]: { rule_id: id, judge, score: { caught: 0, missed: 0, passed: said === 'pass' ? 1 : 0, false_alarms: 0, unscored: said === 'unsure' ? 1 : 0 }, examples: [{ example_index: 0, expect: 'pass', result: said }] } })
    writingRulesApi.test.mockImplementation(async (ids, options) => (options?.judge ? result('default:voice', 'jev', 'unsure') : result(OWN.id, 'app', 'pass')))
    const user = open()
    const button = await screen.findByRole('button', { name: 'Test rules' })
    expect(screen.getByText('Sends every rule checked by an AI, on or off, with its examples, to Jev, an outside service.')).toBeInTheDocument()
    await user.click(button)
    expect(await within(screen.getByRole('region', { name: 'Voice' })).findByText('Not sure')).toBeInTheDocument()
    expect(writingRulesApi.test).toHaveBeenCalledWith(rules().filter((rule) => rule.check_type === 'llm_eval').map((rule) => rule.id), { judge: true })

    writingRulesApi.test.mockImplementation(async (ids, options) => {
      if (options?.judge) throw Object.assign(failure(429, 'Your limit of 200 judge calls a day is reached.'), { code: 'judge_limit' })
      return result(OWN.id, 'app', 'pass')
    })
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Your limit of 200 judge calls a day is reached.')
    expect(within(screen.getByRole('region', { name: 'הכללים שלי' })).getByText('Test passed')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Voice' })).queryByText('Not sure')).toBeNull()
  })

  it('offers another try when the rules do not load, and asks for none while viewing as a user', async () => {
    writingRulesApi.list.mockRejectedValueOnce(failure(500, 'no'))
    const user = open()
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Voice' })).toBeInTheDocument()
    cleanup()
    writingRulesApi.list.mockClear()
    open('/settings/rules', { login: 'alice' })
    expect(screen.getByText('Viewing as alice cannot open writing rules.')).toBeInTheDocument()
    expect(writingRulesApi.list).not.toHaveBeenCalled()
  })
})

describe('the rule form', () => {
  it('adds a rule: only the fields of the chosen check, an error at its field, then the save', async () => {
    const user = open('/settings/rules/new')
    const name = await screen.findByLabelText('Name')
    await user.type(screen.getByLabelText('Words or phrases'), 'hype')
    await save(user)
    expect(name).toHaveAccessibleDescription('Must be text of 1 to 120 characters.')
    expect(name).toHaveFocus()
    expect(writingRulesApi.save).not.toHaveBeenCalled()

    await user.type(name, 'Short threads')
    await user.selectOptions(screen.getByLabelText('Check'), 'Most posts in a thread')
    expect(screen.queryByLabelText('Words or phrases')).toBeNull()
    expect(screen.queryByLabelText('Applies to')).toBeNull()
    await user.type(screen.getByLabelText('Posts'), '10')
    await user.selectOptions(screen.getByLabelText('Category'), 'New category')
    await user.type(screen.getByLabelText('Category name'), 'Mine')
    await user.click(screen.getByRole('button', { name: 'Add example' }))
    await user.type(screen.getByLabelText('Post 1'), 'One')
    await user.click(screen.getByRole('button', { name: 'Add post to example 1' }))
    await user.type(screen.getByLabelText('Post 2'), 'Two')
    await save(user)
    expect(writingRulesApi.save).toHaveBeenCalledWith({
      title: 'Short threads', description: '', category: 'Mine', scope: 'thread', check_type: 'deterministic', severity: 'warning',
      config: { matcher: 'structure', assert: 'max_posts', value: 10 }, examples: [{ expect: 'pass', posts: ['One', 'Two'] }]
    })
    await listShows()
    expect(screen.getByText('Rule saved')).toBeInTheDocument()
  })

  it('edits a rule with its version, and shows what the server says about a pattern at the pattern', async () => {
    const user = open(`/settings/rules/${OWN.id}`)
    expect(await screen.findByLabelText('Words or phrases')).toHaveValue('מהפכני\ngame changer')
    expect(writingRulesApi.list).toHaveBeenCalledWith({ examples: true })
    expect(screen.getByLabelText('Find them after a Hebrew prefix too')).toBeChecked()
    await user.selectOptions(screen.getByLabelText('Check'), 'Pattern (regular expression)')
    await user.type(screen.getByLabelText('Pattern'), 'a(')
    writingRulesApi.save.mockRejectedValueOnce(failure(400, 'save[0]: config.pattern cannot be used: missing closing ): `a(`'))
    await save(user)
    await waitFor(() => expect(screen.getByLabelText('Pattern')).toHaveAccessibleDescription(/Cannot be used: missing closing \)/))
    expect(writingRulesApi.save).toHaveBeenCalledWith(expect.objectContaining({ id: OWN.id, version: 4, examples: OWN.examples, config: { matcher: 'regex', pattern: 'a(', ignore_case: false, must: 'not_match' } }))
    expect(writingRulesApi.save.mock.calls[0][0]).not.toHaveProperty('enabled')
  })

  it('after a change made elsewhere, keeps what was typed until the person asks for the newest', async () => {
    writingRulesApi.save.mockRejectedValue(failure(412, 'old'))
    const user = open(`/settings/rules/${OWN.id}`)
    await user.type(await screen.findByLabelText('Name'), '!')
    await save(user)
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.getByLabelText('Name')).toHaveValue('בלי הייפ!')
    writingRulesApi.list.mockImplementation(async () => ({ rules: [{ ...OWN, title: 'Newest', version: 5 }], judge_on: false }))
    await save(user)
    await user.click(await screen.findByRole('button', { name: 'Load newest' }))
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue('Newest'))
  })

  it('keeps what was typed when the form is left, saves it over the version it was typed on, and can discard it', async () => {
    const user = open(`/settings/rules/${OWN.id}`)
    await user.type(await screen.findByLabelText('Name'), '!')
    await user.click(screen.getByRole('link', { name: 'Back to rules' }))
    await listShows()
    expect(screen.getByText('Rule not saved. Open it again to go on.')).toBeInTheDocument()
    writingRulesApi.list.mockImplementation(async () => ({ rules: [{ ...OWN, version: 5 }], judge_on: false }))
    const again = async () => user.click(await screen.findByRole('link', { name: 'בלי הייפ' }))
    await again()
    expect(await screen.findByLabelText('Name')).toHaveValue('בלי הייפ!')
    writingRulesApi.save.mockRejectedValueOnce(failure(500, 'no'))
    await save(user)
    expect(writingRulesApi.save).toHaveBeenLastCalledWith(expect.objectContaining({ version: 4 }))
    await user.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(screen.getByLabelText('Name')).toHaveValue('בלי הייפ!')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    expect(screen.getByLabelText('Name')).toHaveValue('בלי הייפ')
    expect(screen.queryByText('These changes are not saved yet.')).toBeNull()
    await user.click(screen.getByRole('link', { name: 'Back to rules' }))
    await listShows()
    expect(keptForm(OWN.id)).toBeUndefined()
  })

  const asksBeforeUnload = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

  it('saves kept text after the switch of its own rule was used, and asks before the page is closed until then', async () => {
    const user = open(`/settings/rules/${OWN.id}`)
    const name = await screen.findByLabelText('Name')
    expect(asksBeforeUnload()).toBe(false)
    await user.type(name, '!')
    await user.click(screen.getByRole('link', { name: 'Back to rules' }))
    expect(asksBeforeUnload()).toBe(true)
    await user.click(await screen.findByRole('switch', { name: 'Use rule: בלי הייפ' }))
    await waitFor(() => expect(keptForm(OWN.id).version).toBe(5))
    await user.click(screen.getByRole('link', { name: 'בלי הייפ' }))
    await screen.findByText('These changes are not saved yet.')
    await save(user)
    expect(writingRulesApi.save).toHaveBeenLastCalledWith(expect.objectContaining({ version: 5, title: 'בלי הייפ!' }))
    await listShows()
    expect(asksBeforeUnload()).toBe(false)
  })

  it('opens a rule only after its switch was saved, and keeps the version when the rule also changed elsewhere', async () => {
    const user = open()
    let answer
    writingRulesApi.save.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    await user.click(await screen.findByRole('switch', { name: 'Use rule: בלי הייפ' }))
    keepForm(OWN.id, { form: {}, version: 4 })
    await user.click(screen.getByRole('link', { name: 'בלי הייפ' }))
    expect(writingRulesApi.list).toHaveBeenCalledTimes(1)
    forgetForm()
    answer({ saved: [{ version: 5 }] })
    expect(await screen.findByLabelText('Name')).toBeInTheDocument()

    keepForm(OWN.id, { form: {}, version: 4 })
    raiseKeptVersion(OWN.id, 6)
    expect(keptForm(OWN.id).version).toBe(4)
    raiseKeptVersion(OWN.id, 5)
    expect(keptForm(OWN.id).version).toBe(5)
  })

  it('does not count a change that was typed back as unsaved', async () => {
    const user = open(`/settings/rules/${OWN.id}`)
    const name = await screen.findByLabelText('Name')
    await user.type(name, '!')
    await user.click(screen.getByRole('link', { name: 'Back to rules' }))
    await user.click(await screen.findByRole('link', { name: 'בלי הייפ' }))
    await user.type(await screen.findByLabelText('Name'), '{Backspace}')
    expect(keptForm(OWN.id)).toBeUndefined()
  })

  it('leaves the page alone when a save ends after the form was left', async () => {
    let end
    const slow = () => writingRulesApi.save.mockImplementationOnce(() => new Promise((resolve, reject) => { end = { resolve, reject } }))
    const user = open('/settings/rules/new')
    const start = async (text) => {
      await user.type(await screen.findByLabelText('Name'), text)
      await user.type(screen.getByLabelText('Words or phrases'), 'hype')
      slow()
      await save(user)
      await user.click(screen.getByRole('link', { name: 'Back to rules' }))
      await listShows()
      expect(screen.queryByText('Rule not saved. Open it again to go on.')).toBeNull()
      await user.click(screen.getByRole('link', { name: 'New rule' }))
      expect(await screen.findByLabelText('Name')).toHaveValue('')
    }
    await start('Calm')
    await user.type(screen.getByLabelText('Name'), 'Second')
    end.resolve({ saved: [{ version: 1 }] })
    expect(await screen.findByText('Rule saved')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('Second')
    expect(keptForm('new').form.title).toBe('Second')

    await user.clear(screen.getByLabelText('Name'))
    await start('Third')
    end.reject(failure(500, 'no'))
    expect(await screen.findByText('Rule not saved. Open it again to go on.')).toBeInTheDocument()
    expect(keptForm('new').form.title).toBe('Third')
  })

  it('saves text that was typed while an earlier save of the rule ran', async () => {
    let end
    writingRulesApi.save.mockImplementationOnce(() => new Promise((resolve) => { end = resolve }))
    const user = open(`/settings/rules/${OWN.id}`)
    await user.type(await screen.findByLabelText('Name'), '!')
    await save(user)
    await user.type(screen.getByLabelText('Name'), '?')
    await user.click(screen.getByRole('link', { name: 'Back to rules' }))
    end({ saved: [{ version: 5 }] })
    await waitFor(() => expect(keptForm(OWN.id)).toMatchObject({ version: 5, form: { title: 'בלי הייפ!?' } }))
  })

  it('opens an empty form after a new rule was saved', async () => {
    const user = open('/settings/rules/new')
    await user.type(await screen.findByLabelText('Name'), 'Calm')
    await user.type(screen.getByLabelText('Words or phrases'), 'hype')
    await save(user)
    await listShows()
    await user.click(screen.getByRole('link', { name: 'New rule' }))
    expect(await screen.findByLabelText('Name')).toHaveValue('')
  })

  it('deletes an own rule, resets a changed default, and offers neither for an unchanged one', async () => {
    let user = open(`/settings/rules/${OWN.id}`)
    await user.click(await screen.findByRole('button', { name: 'Delete rule' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete rule' }))
    await listShows()
    expect(writingRulesApi.remove).toHaveBeenLastCalledWith(OWN.id)
    cleanup()
    user = open('/settings/rules/default%3Avoice')
    await user.click(await screen.findByRole('button', { name: 'Reset rule' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reset rule' }))
    await listShows()
    expect(writingRulesApi.remove).toHaveBeenLastCalledWith('default:voice')
    cleanup()
    open('/settings/rules/default%3Aclarity')
    expect(await screen.findByLabelText('Question')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^(Delete|Reset) rule$/ })).toBeNull()
  })

  it('says that a rule deleted elsewhere is gone, and takes a second delete as done', async () => {
    writingRulesApi.save.mockRejectedValue(failure(404, 'save[0].id is not a writing rule of this account'))
    writingRulesApi.remove.mockRejectedValue(failure(404, 'gone'))
    const user = open(`/settings/rules/${OWN.id}`)
    await screen.findByLabelText('Name')
    await save(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('This rule does not exist any more.')
    await user.click(screen.getByRole('button', { name: 'Delete rule' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete rule' }))
    await listShows()
  })

  it('says so when the rule is gone', async () => {
    open('/settings/rules/11111111-1111-4111-8111-111111111111')
    expect(await screen.findByText('This rule does not exist any more.')).toBeInTheDocument()
  })
})
