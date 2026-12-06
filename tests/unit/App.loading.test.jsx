import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import App from '../../src/App.jsx'

// The session check never answers here, so the loading screen stays on screen.
vi.mock('../../src/utils/api', () => ({
  authApi: { providers: vi.fn(() => new Promise(() => {})), me: vi.fn(() => new Promise(() => {})) },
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
