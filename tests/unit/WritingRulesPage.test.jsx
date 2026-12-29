import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { writingRulesApi } from '../../src/utils/api'
import { failure, listShows, open, OWN, reset, rules, listed } from './helpers/writingRulesPage.jsx'

// The writing rules pages (#1053 Task 6), by role and text.
vi.mock('../../src/utils/api', () => ({
  writingRulesApi: { list: vi.fn(), save: vi.fn(), saveAll: vi.fn(), remove: vi.fn(), test: vi.fn() },
  authApi: { logout: vi.fn() }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

beforeEach(reset)
afterEach(cleanup)

describe('the list of rules', () => {
  it('groups the rules by category, the own category last, and links each to its form', async () => {
    open()
    const own = await screen.findByRole('region', { name: 'הכללים שלי' })
    expect(within(own).getByRole('link', { name: 'בלי הייפ' })).toHaveAttribute('href', `/settings/rules/${OWN.id}`)
    expect(own).toHaveTextContent('Checked by the appEvery postError')
    expect(within(screen.getByRole('region', { name: 'Voice' })).getByText('Checked by an AI')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent)).toEqual(['Presets', 'Formatting', 'Structure', 'Voice', 'Sources and media', 'Workflow', 'הכללים שלי'])
    expect(screen.getByRole('link', { name: 'New rule' })).toHaveAttribute('href', '/settings/rules/new')
  })

  it('says which presets a rule is in, and can show the rules of one preset', async () => {
    const hebrew = { ...OWN, id: 'r-he', title: 'Hebrew only', presets: ['X thread, Hebrew', 'Blog'] }
    const other = { ...OWN, id: 'r-li', title: 'LinkedIn only', presets: ['LinkedIn'] }
    writingRulesApi.list.mockResolvedValue(listed([...rules(), hebrew, other]))
    const user = open()
    const own = await screen.findByRole('region', { name: 'הכללים שלי' })
    expect(own).toHaveTextContent('In X thread, Hebrew; Blog')
    await user.selectOptions(screen.getByLabelText('Show'), 'Rules of LinkedIn')
    expect(within(own).getAllByRole('link').map((one) => one.textContent)).toEqual(['LinkedIn only'])
    await user.selectOptions(screen.getByLabelText('Show'), 'Rules of Default')
    expect(within(own).getAllByRole('link').map((one) => one.textContent)).toEqual(['בלי הייפ'])
    await user.selectOptions(screen.getByLabelText('Show'), 'All rules')
    expect(within(own).getByRole('link', { name: 'Hebrew only' })).toBeInTheDocument()
  })

  it('shows the default preset and a way to make one before there is another, and no filter yet', async () => {
    open()
    const presets = await screen.findByRole('region', { name: 'Presets' })
    expect(presets).toHaveTextContent('A preset holds the rules for one kind of writing')
    expect(within(presets).getByRole('link', { name: 'New preset' })).toHaveAttribute('href', '/settings/rules/preset')
    expect(within(presets).getByRole('link', { name: 'Default' })).toHaveAttribute('href', '/settings/rules/preset/Default')
    expect(presets).toHaveTextContent(`${rules().length} rulesDefault preset`)
    expect(screen.queryByLabelText('Show')).toBeNull()
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Presets')
  })

  it('lists each preset with its number of rules and a link to change it, also one with no rule', async () => {
    const hebrew = { ...OWN, id: 'r-he', title: 'Hebrew only', presets: ['X thread, Hebrew'] }
    writingRulesApi.list.mockResolvedValue(listed([...rules(), hebrew, { ...OWN, id: 'r-2', title: 'Second', presets: ['x thread, hebrew', 'Blog'] }], { kept: [{ id: 'p-1', name: 'Empty one' }] }))
    open()
    const presets = await screen.findByRole('region', { name: 'Presets' })
    expect(within(presets).getByRole('link', { name: 'X thread, Hebrew' })).toHaveAttribute('href', '/settings/rules/preset/X%20thread%2C%20Hebrew')
    expect(within(presets).getAllByRole('link').map((one) => one.textContent)).toEqual(['New preset', 'Default', 'Empty one', 'X thread, Hebrew', 'Blog'])
    expect(presets).toHaveTextContent('2 rules')
    expect(presets).toHaveTextContent('0 rules')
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
    writingRulesApi.test.mockResolvedValueOnce({ results: {}, error: failure(500, 'no') })
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not test every rule. Try again.')

    const examples = [{ expect: 'fail', result: 'fail' }, { expect: 'fail', result: 'pass' }, { expect: 'pass', result: 'pass' }].map((one, i) => ({ example_index: i, ...one }))
    writingRulesApi.test.mockResolvedValue({ results: { [OWN.id]: { rule_id: OWN.id, score: { caught: 1, missed: 1, passed: 1, false_alarms: 0, unscored: 0 }, examples }, 'default:open_marks': { rule_id: 'default:open_marks', examples: [] } } })
    await user.click(button)
    const own = screen.getByRole('region', { name: 'הכללים שלי' })
    expect(await within(own).findByText('Test failed')).toBeInTheDocument()
    expect(own).toHaveTextContent('Caught 1 of 2Passed 1 of 1Wrong on example 2')
    const byApp = rules().filter((rule) => rule.check_type === 'deterministic')
    expect(writingRulesApi.test).toHaveBeenLastCalledWith(byApp.map((rule) => rule.id))
    expect(screen.getByText(`1 rule failed. 1 rule without examples. ${rules().length - byApp.length} rules checked by an AI: not tested here.`)).toBeInTheDocument()
  })

  it('asks Jev about the rules for an AI when the server can, and keeps the results of the app when Jev does not answer', async () => {
    writingRulesApi.list.mockResolvedValue(listed(rules(), { judge: true }))
    const result = (id, judge, said) => ({ [id]: { rule_id: id, judge, score: { caught: 0, missed: 0, passed: said === 'pass' ? 1 : 0, false_alarms: 0, unscored: said === 'unsure' ? 1 : 0 }, examples: [{ example_index: 0, expect: 'pass', result: said }] } })
    writingRulesApi.test.mockImplementation(async (ids, options) => ({ results: options?.judge ? result('default:voice', 'jev', 'unsure') : result(OWN.id, 'app', 'pass') }))
    const user = open()
    const button = await screen.findByRole('button', { name: 'Test rules' })
    expect(screen.getByText('Sends every rule checked by an AI, on or off, with its examples, to Jev, an outside service.')).toBeInTheDocument()
    const rowOf = (id) => screen.getByText(rules().find((rule) => rule.id === id).title).closest('li')
    await user.click(button)
    expect(await within(screen.getByRole('region', { name: 'Voice' })).findByText('Not sure')).toBeInTheDocument()
    expect(writingRulesApi.test).toHaveBeenCalledWith(rules().filter((rule) => rule.check_type === 'llm_eval').map((rule) => rule.id), { judge: true })

    writingRulesApi.test.mockImplementation(async (ids, options) => {
      const refused = Object.assign(failure(429, 'Your limit of 200 judge calls a day is reached.'), { code: 'judge_limit' })
      return options?.judge ? { results: result('default:clarity', 'jev', 'pass'), error: refused } : { results: result(OWN.id, 'app', 'pass') }
    })
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Your limit of 200 judge calls a day is reached.')
    expect(within(screen.getByRole('region', { name: 'הכללים שלי' })).getByText('Test passed')).toBeInTheDocument()
    // One request to Jev worked and one did not: its results stay, and the rules of the other say that they were not tested.
    expect(rowOf('default:clarity')).toHaveTextContent('Test passed')
    expect(rowOf('default:voice')).toHaveTextContent('Not tested')
    expect(screen.getByText(`2 rules passed. ${rules().length - 2} rules not tested.`)).toBeInTheDocument()

    // Jev's calls are counted: when the app cannot test, Jev is not asked.
    writingRulesApi.test.mockClear()
    writingRulesApi.test.mockResolvedValue({ results: {}, error: failure(404, 'gone') })
    await user.click(button)
    expect(await screen.findByText('Your rules changed elsewhere. Load the page again.')).toBeInTheDocument()
    expect(writingRulesApi.test).toHaveBeenCalledTimes(1)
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

describe('a preset', () => {
  const tickBox = (name) => screen.getByRole('checkbox', { name })
  const savePreset = (user) => user.click(screen.getByRole('button', { name: 'Save preset' }))
  const saved = async (changes) => changes.map(({ id, version }) => ({ id, version: version + 1 }))
  const voice = rules().find((rule) => rule.title === 'Sounds like a person')

  it('a new one is made with several rules in one save, and goes back to the list', async () => {
    writingRulesApi.saveAll.mockImplementation(saved)
    const user = open('/settings/rules/preset')
    await screen.findByRole('heading', { name: 'New preset', level: 1 })
    expect(screen.queryByRole('button', { name: 'Delete preset' })).toBeNull()
    await user.type(screen.getByLabelText('Name'), ' X thread, Hebrew ')
    await user.click(tickBox('בלי הייפ'))
    await user.click(tickBox('Sounds like a person'))
    await savePreset(user)
    expect(writingRulesApi.saveAll).toHaveBeenCalledWith(
      [{ id: voice.id, version: voice.version, presets: ['X thread, Hebrew'] }, { id: OWN.id, version: 4, presets: ['X thread, Hebrew'] }],
      { save: [{ name: 'X thread, Hebrew' }] }
    )
    expect(await listShows()).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Preset saved')
  })

  it('needs a name that no other preset has, and can be made with no rule yet', async () => {
    writingRulesApi.list.mockResolvedValue(listed([...rules(), { ...OWN, id: 'r-b', title: 'Blog rule', presets: ['Blog'] }]))
    writingRulesApi.saveAll.mockImplementation(saved)
    const user = open('/settings/rules/preset')
    await screen.findByRole('heading', { name: 'New preset', level: 1 })
    await savePreset(user)
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription(expect.stringContaining('Give the preset a name.'))
    expect(screen.getByLabelText('Name')).toHaveFocus()
    for (const taken of ['blog', 'default']) {
      await user.clear(screen.getByLabelText('Name'))
      await user.type(screen.getByLabelText('Name'), taken)
      await savePreset(user)
      expect(screen.getByLabelText('Name')).toHaveAccessibleDescription(expect.stringContaining('A preset with this name exists.'))
    }
    expect(writingRulesApi.saveAll).not.toHaveBeenCalled()
    await user.clear(screen.getByLabelText('Name'))
    await user.type(screen.getByLabelText('Name'), 'LinkedIn')
    await savePreset(user)
    expect(writingRulesApi.saveAll).toHaveBeenCalledWith([], { save: [{ name: 'LinkedIn' }] })
    await listShows()
  })

  it('an existing one opens with its rules ticked; a new name, a ticked and an unticked rule are saved together', async () => {
    const one = { ...OWN, id: 'r-1', title: 'First', presets: ['Blog', 'LinkedIn'], version: 2 }
    const two = { ...OWN, id: 'r-2', title: 'Second', presets: ['blog'], version: 7 }
    writingRulesApi.list.mockResolvedValue(listed([...rules(), one, two]))
    writingRulesApi.saveAll.mockImplementation(saved)
    // The address can write the name in another case.
    const user = open('/settings/rules/preset/blog')
    await screen.findByRole('heading', { name: 'Edit preset', level: 1 })
    expect(screen.getByLabelText('Name')).toHaveValue('Blog')
    expect(tickBox('First')).toBeChecked()
    expect(tickBox('Second')).toBeChecked()
    expect(tickBox('בלי הייפ')).not.toBeChecked()
    await user.type(screen.getByLabelText('Name'), ' posts')
    await user.click(tickBox('Second'))
    await user.click(tickBox('בלי הייפ'))
    await savePreset(user)
    // The rules go under the name the preset has now; the new name comes after them, in the same save.
    expect(writingRulesApi.saveAll).toHaveBeenCalledWith([{ id: OWN.id, version: 4, presets: ['Blog'] }, { id: 'r-2', version: 7, presets: [] }], { save: [{ name: 'Blog posts', from: 'Blog' }] })
    await listShows()
  })

  it('the default preset can get a name; a rule in no other preset stays, and one that is also in another can leave', async () => {
    const both = { ...OWN, id: 'r-1', title: 'In both', presets: ['Default', 'Blog'], version: 2 }
    const blog = { ...OWN, id: 'r-2', title: 'Blog only', presets: ['Blog'], version: 3 }
    writingRulesApi.list.mockResolvedValue(listed([...rules(), both, blog]))
    writingRulesApi.saveAll.mockImplementation(saved)
    const user = open('/settings/rules/preset/Default')
    await screen.findByRole('heading', { name: 'Edit preset', level: 1 })
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription(expect.stringContaining('The default preset'))
    expect(screen.queryByRole('button', { name: 'Delete preset' })).toBeNull()
    expect(tickBox('בלי הייפ')).toBeChecked()
    expect(tickBox('בלי הייפ')).toBeDisabled()
    expect(tickBox('In both')).toBeChecked()
    expect(tickBox('Blog only')).not.toBeChecked()
    await user.click(tickBox('In both'))
    await user.click(tickBox('Blog only'))
    await user.clear(screen.getByLabelText('Name'))
    await user.type(screen.getByLabelText('Name'), 'Everything')
    await savePreset(user)
    expect(writingRulesApi.saveAll).toHaveBeenCalledWith([{ id: 'r-1', version: 2, presets: ['Blog'] }, { id: 'r-2', version: 3, presets: ['Blog', 'Default'] }], { save: [{ name: 'Everything', from: 'Default' }] })
  })

  it('is deleted after a question, and a save that changes nothing sends nothing', async () => {
    writingRulesApi.list.mockResolvedValue(listed([...rules(), { ...OWN, id: 'r-1', title: 'First', presets: ['Blog'] }]))
    writingRulesApi.saveAll.mockResolvedValue([])
    const user = open('/settings/rules/preset/Blog')
    await screen.findByRole('heading', { name: 'Edit preset', level: 1 })
    await savePreset(user)
    await listShows()
    expect(writingRulesApi.saveAll).not.toHaveBeenCalled()
    cleanup()
    const again = open('/settings/rules/preset/Blog')
    await again.click(await screen.findByRole('button', { name: 'Delete preset' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Its rules stay.')
    await again.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete preset' }))
    expect(writingRulesApi.saveAll).toHaveBeenCalledWith([], { delete: ['Blog'] })
    await listShows()
    expect(screen.getByRole('status')).toHaveTextContent('Preset deleted')
  })

  it('says so when the rules changed elsewhere, reads them again, and keeps the page', async () => {
    writingRulesApi.saveAll.mockRejectedValue(failure(412, 'old'))
    const user = open('/settings/rules/preset')
    await screen.findByRole('heading', { name: 'New preset', level: 1 })
    await user.type(screen.getByLabelText('Name'), 'Blog')
    await user.click(tickBox('בלי הייפ'))
    await savePreset(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Your rules changed elsewhere.')
    expect(writingRulesApi.list).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole('heading', { name: 'New preset', level: 1 })).toBeInTheDocument()
  })

  it('says that only part was saved when a later request of a long save fails, and reads the rules again', async () => {
    writingRulesApi.saveAll.mockRejectedValue(Object.assign(failure(500, 'down'), { saved: [{ id: OWN.id, version: 5 }] }))
    const user = open('/settings/rules/preset')
    await screen.findByRole('heading', { name: 'New preset', level: 1 })
    await user.type(screen.getByLabelText('Name'), 'Blog')
    await user.click(tickBox('בלי הייפ'))
    await savePreset(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Only part of the preset was saved.')
    await waitFor(() => expect(writingRulesApi.list).toHaveBeenCalledTimes(2)) // the message shows just before the rules are read again
  })

  it('a name that is not a preset says that it is gone', async () => {
    open('/settings/rules/preset/Nope')
    expect(await screen.findByText('This preset does not exist any more.')).toBeInTheDocument()
  })
})
