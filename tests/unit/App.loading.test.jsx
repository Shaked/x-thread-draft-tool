import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import App from '../../src/App.jsx'
import { authApi } from '../../src/utils/api'

// The session check never answers here, so the loading screen stays on screen.
vi.mock('../../src/utils/api', () => ({
  authApi: { providers: vi.fn(() => new Promise(() => {})), me: vi.fn(() => new Promise(() => {})) },
  draftsApi: { list: vi.fn(() => new Promise(() => {})) },
  writingRulesApi: { list: vi.fn(async () => ({ rules: [], presets: [{ name: 'Default', rules: 0, default: true }], judge_on: false })) },
  adminApi: { flags: vi.fn(() => new Promise(() => {})) }
}))

describe('App loading screen', () => {
  afterEach(() => cleanup())

  it('puts the logo and the app name 8 px apart (Inline gap 2, the style guide parts-of-one-group step)', () => {
    render(<App />)
    const name = screen.getByText('X Thread Draft Tool')
    const row = name.closest('.ui-inline')
    expect(row).toHaveClass('ui-inline--gap-2')
    expect(row).not.toHaveClass('ui-inline--gap-3')
  })
})

describe('the writing rules route (#1053)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState({}, '', '/')
  })

  it.each([['on', 'Writing rules', '/settings/rules'], ['off', 'Your threads', '/']])('with the flag %s shows %s', async (writing_rules, heading, path) => {
    window.history.replaceState({}, '', '/settings/rules')
    authApi.me.mockResolvedValueOnce({ user: { login: 'bob', flags: { writing_rules } } })
    render(<App />)
    expect(await screen.findByRole('heading', { name: heading, level: 1 }, { timeout: 5000 })).toBeInTheDocument()
    expect(window.location.pathname).toBe(path)
  })
})
