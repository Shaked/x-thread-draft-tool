import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RuleCheck from '../../src/components/RuleCheck.jsx'
import { ruleCheckApi, writingRulesApi } from '../../src/utils/api'
import { CurrentUserContext } from '../../src/utils/currentUser'
import { ToastProvider } from '../../src/ui/Toast.jsx'

// "Check rules" in the editor (#1053 Task 7), by role and text.
vi.mock('../../src/utils/api', () => ({ ruleCheckApi: { read: vi.fn(), ask: vi.fn(), preset: vi.fn(), attach: vi.fn() }, writingRulesApi: { list: vi.fn() } }))

const POSTS = [{ id: 'p1', text: 'Hello there' }, { id: 'p2', text: 'זה כלי מהפכני ממש' }]
const FINDING = { rule_id: 'r1', title: 'בלי הייפ', severity: 'error', post_id: 'p2', post_index: 2, start: 7, end: 13, match: 'מהפכני', message: 'This is on the list of words to avoid.' }
const QUESTION = { rule_id: 'default:voice', title: 'Sounds like a person', severity: 'warning', question: 'Is it human?', post_ids: ['p1', 'p2'], answers: [] }
const CHECK = { version: 3, findings: [FINDING], counts: { errors: 1, warnings: 0 }, truncated: false, unfinished: [], questions: [QUESTION], unanswered: ['default:voice'], judge_on: false }
const failure = (status, message, code) => Object.assign(new Error(message), { status, code })
const flush = vi.fn()

function open({ flag = 'on', ...props } = {}) {
  render(
    <CurrentUserContext.Provider value={{ id: 'u1', flags: { writing_rules: flag } }}>
      <ToastProvider>
        <RuleCheck draftId="d1" posts={POSTS} locked={false} off={false} disabled={false} conflict={false} flush={flush} {...props} />
        {POSTS.map((post) => <div key={post.id} className="thread-post"><textarea aria-label={post.id} defaultValue={post.text} /></div>)}
      </ToastProvider>
    </CurrentUserContext.Provider>
  )
  return userEvent.setup()
}
const check = (user) => user.click(screen.getByRole('button', { name: 'Check rules' }))

beforeEach(() => {
  vi.clearAllMocks()
  flush.mockResolvedValue(true)
  ruleCheckApi.read.mockResolvedValue(CHECK)
  window.scrollBy = vi.fn()
})
afterEach(cleanup)

describe('Check rules', () => {
  it('is not there with the flag off, or where the draft cannot be edited', () => {
    open({ flag: 'off' })
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    open({ off: true })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('saves first, lists what the app found by post, and a tap goes to the words in the post', async () => {
    const user = open()
    await check(user)
    const post = await screen.findByRole('region', { name: 'Post 2' })
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(ruleCheckApi.read.mock.invocationCallOrder[0])
    expect(screen.getByRole('status')).toHaveTextContent('The check found 1 error. 1 question for an AI still needs an answer.')
    expect(screen.getByText('No answer yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Judge' })).toBeNull()
    await user.click(within(post).getByRole('button', { name: /בלי הייפ/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const box = screen.getByLabelText('p2')
    expect(box).toHaveFocus()
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe('מהפכני')
  })

  it('checks nothing when the edits cannot be saved, says why a check failed, and tries again', async () => {
    flush.mockResolvedValueOnce(false)
    const user = open()
    await check(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Your edits are not saved yet, so nothing was checked.')
    expect(ruleCheckApi.read).not.toHaveBeenCalled()
    ruleCheckApi.read.mockRejectedValueOnce(failure(500, 'HTTP 500'))
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Could not check the draft.')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Post 2' })).toBeInTheDocument()
  })

  it('says so when another app changes the draft while the panel is open, and checks again', async () => {
    const at = (posts) => (
      <CurrentUserContext.Provider value={{ id: 'u1', flags: { writing_rules: 'on' } }}>
        <ToastProvider><RuleCheck draftId="d1" posts={posts} locked={false} off={false} disabled={false} conflict={false} flush={flush} /></ToastProvider>
      </CurrentUserContext.Provider>
    )
    const { rerender } = render(at(POSTS))
    const user = userEvent.setup()
    await check(user)
    await screen.findByRole('region', { name: 'Post 2' })
    rerender(at([POSTS[0], { ...POSTS[1], text: 'new' }]))
    expect(screen.getByRole('alert')).toHaveTextContent('The draft changed after this check.')
    expect(screen.queryByRole('region', { name: 'Post 2' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Post 2' })).toBeInTheDocument()
    expect(ruleCheckApi.read).toHaveBeenCalledTimes(2)
    rerender(at([POSTS[0], { ...POSTS[1], text: 'new', images: [{ url: 'https://example.com/a.png' }] }]))
    expect(screen.getByRole('alert')).toHaveTextContent('The draft changed after this check.')
  })

  it('checks a locked draft in the browser with the rules of its preset, and sends nothing of it', async () => {
    writingRulesApi.list.mockResolvedValue({ rules: [
      { id: 'r1', title: 'No hype', severity: 'warning', scope: 'post', enabled: true, check_type: 'deterministic', config: { matcher: 'banned_words', words: ['hello'], match: 'word', hebrew_prefixes: false } },
      { ...QUESTION, id: 'default:voice', scope: 'post', enabled: true, check_type: 'llm_eval', config: { question: 'Is it human?' } },
      // A rule of another preset is left out until the draft is attached to that preset, as on the server.
      { ...QUESTION, id: 'r2', presets: ['LinkedIn'], scope: 'post', enabled: true, check_type: 'llm_eval', config: { question: 'Is it formal?' } },
      { ...QUESTION, id: 'r3', presets: ['LinkedIn'], scope: 'post', enabled: true, check_type: 'llm_eval', config: { question: 'Is it short?' } }
    ], presets: [{ name: 'Everything', rules: 2, default: true }, { name: 'LinkedIn', rules: 2 }] })
    let attached = 'Everything'
    ruleCheckApi.preset.mockImplementation(async () => ({ preset: attached, presets: ['Everything', 'LinkedIn'] }))
    ruleCheckApi.attach.mockImplementation(async (id, name) => { attached = name })
    const user = open({ locked: true, draftId: 'd-locked' })
    await check(user)
    expect(await screen.findByRole('region', { name: 'Post 1' })).toHaveTextContent('No hype')
    expect(screen.getByRole('status')).toHaveTextContent('The check found 1 warning. This draft is locked, so 1 question for an AI was not asked.')
    expect(writingRulesApi.list).toHaveBeenCalledWith()
    await user.selectOptions(screen.getByLabelText('Preset'), 'LinkedIn')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('This draft is locked, so 2 questions for an AI were not asked.'))
    expect(ruleCheckApi.attach).toHaveBeenCalledWith('d-locked', 'LinkedIn')
    expect(screen.queryByRole('region', { name: 'Post 1' })).toBeNull()
    for (const call of [flush, ruleCheckApi.read, ruleCheckApi.ask]) expect(call).not.toHaveBeenCalled()
  })

  it('drops an answer of Jev that comes back after another preset was chosen', async () => {
    const withPresets = { ...CHECK, judge_on: true, preset: 'Default', presets: ['Default', 'LinkedIn'] }
    ruleCheckApi.read.mockResolvedValueOnce(withPresets).mockResolvedValue({ ...withPresets, preset: 'LinkedIn', findings: [] })
    ruleCheckApi.attach.mockResolvedValue({})
    let answer
    ruleCheckApi.ask.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const user = open({ draftId: 'd-late' })
    await check(user)
    await user.click(await screen.findByRole('button', { name: 'Judge' }))
    await user.selectOptions(screen.getByLabelText('Preset'), 'LinkedIn')
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Post 2' })).toBeNull())
    await screen.findByRole('button', { name: 'Judge' })
    answer(withPresets)
    await new Promise((done) => setTimeout(done, 20))
    expect(screen.queryByRole('region', { name: 'Post 2' })).toBeNull()
    expect(screen.getByLabelText('Preset')).toHaveValue('LinkedIn')
  })

  it('shows the preset of the draft, attaches the draft to the one chosen and checks again, and has no chooser with one preset', async () => {
    const withPresets = { ...CHECK, judge_on: true, preset: 'Default', presets: ['Default', 'X thread, Hebrew', 'LinkedIn'] }
    const order = []
    ruleCheckApi.read.mockImplementation(async () => { order.push('read'); return order.includes('attach') ? { ...withPresets, preset: 'LinkedIn' } : withPresets })
    ruleCheckApi.attach.mockImplementation(async () => { order.push('attach') })
    ruleCheckApi.ask.mockResolvedValue({ ...withPresets, preset: 'LinkedIn' })
    const user = open({ draftId: 'd-presets' })
    await check(user)
    expect(await screen.findByLabelText('Preset')).toHaveValue('Default')
    expect(ruleCheckApi.read).toHaveBeenLastCalledWith('d-presets')
    await user.selectOptions(screen.getByLabelText('Preset'), 'LinkedIn')
    // The chooser stays while the check loads, so the keyboard keeps its place.
    expect(screen.getByLabelText('Preset')).toHaveFocus()
    expect(screen.getByLabelText('Preset')).toHaveValue('LinkedIn')
    await user.click(await screen.findByRole('button', { name: 'Judge' }))
    expect(ruleCheckApi.attach).toHaveBeenCalledWith('d-presets', 'LinkedIn')
    expect(order).toEqual(['read', 'attach', 'read'])
    // Jev is asked with the preset of the draft: no name is sent.
    expect(ruleCheckApi.ask).toHaveBeenCalledWith('d-presets', { version: 3 })
    // The next time the panel opens, the server says the preset.
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await check(user)
    expect(await screen.findByLabelText('Preset')).toHaveValue('LinkedIn')
    // A preset that was deleted meanwhile: the refusal is shown, and another try checks with what the draft has.
    ruleCheckApi.attach.mockRejectedValueOnce(failure(400, 'preset must be one of: Default', 'unknown_preset'))
    await user.selectOptions(screen.getByLabelText('Preset'), 'X thread, Hebrew')
    expect(await screen.findByRole('alert')).toHaveTextContent('preset must be one of: Default')
    ruleCheckApi.read.mockResolvedValueOnce({ ...CHECK, preset: 'Default' })
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('region', { name: 'Post 2' })
    expect(screen.queryByLabelText('Preset')).toBeNull()
  })

  it('asks Jev about the thread or one post when the server can, and shows who answered what', async () => {
    const answer = { judge: 'jev', status: 'partial', result: 'fail', failures: [], posts: [{ post_id: 'p2', result: 'fail', probability: 0.12 }] }
    const byApp = { judge: 'mcp:claude', status: 'current', result: 'fail', failures: [{ post_id: 'p1', evidence: 'Hello', feedback: 'Too stiff' }], posts: [] }
    const old = { judge: 'api', status: 'outdated', result: 'pass', failures: [], posts: null }
    ruleCheckApi.read.mockResolvedValue({ ...CHECK, judge_on: true })
    ruleCheckApi.ask.mockRejectedValueOnce(failure(429, 'The daily limit is reached.', 'judge_limit')).mockResolvedValue({ ...CHECK, judge_on: true, questions: [{ ...QUESTION, answers: [answer, byApp, old] }] })
    const user = open()
    await check(user)
    const judge = await screen.findByRole('button', { name: 'Judge' })
    await user.click(judge)
    expect(await screen.findByRole('alert')).toHaveTextContent('The daily limit is reached.')
    expect(ruleCheckApi.ask).toHaveBeenLastCalledWith('d1', { version: 3 })
    await user.selectOptions(screen.getByLabelText('Ask Jev about'), 'Post 2')
    await user.click(judge)
    expect(await screen.findByText('Failed. The chance that it passes is 12%.')).toBeInTheDocument()
    expect(ruleCheckApi.ask).toHaveBeenLastCalledWith('d1', { version: 3, post_id: 'p2' })
    // The top agrees with the answers: one failed, so it is not green.
    expect(screen.getByRole('status')).toHaveTextContent('The check found 1 error and 1 failed question.')
    expect(screen.getByRole('status').parentElement).toHaveAttribute('data-outcome', 'problems')
    expect(screen.getByText('Judge the whole thread to complete this')).toBeInTheDocument()
    expect(screen.getByText('Out of date')).toBeInTheDocument()
    // Once a current answer passed the question, the old answer of another judge is not shown under a green box.
    ruleCheckApi.ask.mockResolvedValue({ ...CHECK, findings: [], counts: { errors: 0, warnings: 0 }, judge_on: true, questions: [{ ...QUESTION, answers: [{ ...answer, status: 'current', result: 'pass', posts: [] }, old] }] })
    await user.click(judge)
    await waitFor(() => expect(screen.getByRole('status').parentElement).toHaveAttribute('data-outcome', 'clear'))
    expect(screen.queryByText('Out of date')).toBeNull()
    ruleCheckApi.ask.mockResolvedValue({ ...CHECK, judge_on: true, questions: [{ ...QUESTION, answers: [answer, byApp, old] }] })
    await user.click(judge)
    await user.click(screen.getByRole('button', { name: /Too stiff/ }))
    await waitFor(() => expect(screen.getByLabelText('p1')).toHaveFocus())
  })
})
