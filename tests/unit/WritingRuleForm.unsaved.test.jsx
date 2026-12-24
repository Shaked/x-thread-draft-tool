import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { writingRulesApi } from '../../src/utils/api'
import { forgetForm, keepForm, keptForm, raiseKeptVersion } from '../../src/utils/writingRules/unsaved.js'
import { failure, listShows, open, OWN, reset, save } from './helpers/writingRulesPage.jsx'

// The writing rules pages (#1053 Task 6), by role and text.
vi.mock('../../src/utils/api', () => ({
  writingRulesApi: { list: vi.fn(), save: vi.fn(), remove: vi.fn(), test: vi.fn() },
  authApi: { logout: vi.fn() }
}))
vi.mock('../../src/utils/draftCache', () => ({ clearCachedDrafts: vi.fn().mockResolvedValue(undefined) }))

beforeEach(reset)
afterEach(cleanup)

describe('what was typed in the rule form', () => {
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
})
