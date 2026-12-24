import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { writingRulesApi } from '../../src/utils/api'
import { failure, open, OWN, reset, rules } from './helpers/writingRulesPage.jsx'

// The writing rules pages (#1053 Task 6), by role and text.
vi.mock('../../src/utils/api', () => ({
  writingRulesApi: { list: vi.fn(), save: vi.fn(), remove: vi.fn(), test: vi.fn() },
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
    expect(screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent)).toEqual(['Formatting', 'Structure', 'Voice', 'Sources and media', 'Workflow', 'הכללים שלי'])
    expect(screen.getByRole('link', { name: 'New rule' })).toHaveAttribute('href', '/settings/rules/new')
  })

  it('with presets, says which rules are only for one, and can show the rules of one preset', async () => {
    const hebrew = { ...OWN, id: 'r-he', title: 'Hebrew only', presets: ['X thread, Hebrew', 'Blog'] }
    const other = { ...OWN, id: 'r-li', title: 'LinkedIn only', presets: ['LinkedIn'] }
    writingRulesApi.list.mockResolvedValue({ rules: [...rules(), hebrew, other], judge_on: false })
    const user = open()
    const own = await screen.findByRole('region', { name: 'הכללים שלי' })
    expect(own).toHaveTextContent('Only for X thread, Hebrew; Blog')
    await user.selectOptions(screen.getByLabelText('Show'), 'Rules for LinkedIn')
    expect(within(own).queryByRole('link', { name: 'Hebrew only' })).toBeNull()
    for (const name of ['LinkedIn only', 'בלי הייפ']) expect(within(own).getByRole('link', { name })).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Show'), 'All rules')
    expect(within(own).getByRole('link', { name: 'Hebrew only' })).toBeInTheDocument()
  })

  it('has no preset filter while no rule names a preset', async () => {
    open()
    await screen.findByRole('region', { name: 'הכללים שלי' })
    expect(screen.queryByLabelText('Show')).toBeNull()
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
    writingRulesApi.list.mockResolvedValue({ rules: rules(), judge_on: true })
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
