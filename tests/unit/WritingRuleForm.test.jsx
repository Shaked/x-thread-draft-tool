import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { writingRulesApi } from '../../src/utils/api'
import { failure, listShows, open, OWN, reset, save } from './helpers/writingRulesPage.jsx'

// The writing rules pages (#1053 Task 6), by role and text.
vi.mock('../../src/utils/api', () => ({
  writingRulesApi: { list: vi.fn(), save: vi.fn(), remove: vi.fn(), test: vi.fn() },
  authApi: { logout: vi.fn() }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

beforeEach(reset)
afterEach(cleanup)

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
    // A wrong name is shown at the field, by its line.
    const presets = screen.getByLabelText('Presets (optional)')
    await user.type(presets, `ok\n${'x'.repeat(41)}`)
    await save(user)
    expect(presets).toHaveAccessibleDescription(expect.stringContaining('Entry 2 must be text of 1 to 40 characters.'))
    expect(writingRulesApi.save).not.toHaveBeenCalled()
    await user.clear(presets)
    await user.type(presets, 'X thread, Hebrew\n\n LinkedIn ')
    await user.click(screen.getByRole('button', { name: 'Add example' }))
    await user.type(screen.getByLabelText('Post 1'), 'One')
    await user.click(screen.getByRole('button', { name: 'Add post to example 1' }))
    await user.type(screen.getByLabelText('Post 2'), 'Two')
    await save(user)
    expect(writingRulesApi.save).toHaveBeenCalledWith({
      title: 'Short threads', description: '', category: 'Mine', presets: ['X thread, Hebrew', 'LinkedIn'], scope: 'thread', check_type: 'deterministic', severity: 'warning',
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
