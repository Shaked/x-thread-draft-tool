import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import LoginPage, { PROVIDERS_WAIT_MS, X_KNOWN_KEY } from '../../src/components/LoginPage.jsx'
import LinkedNotice, { LINKED_TEXT } from '../../src/components/LinkedNotice.jsx'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { authApi } from '../../src/utils/api'

vi.mock('../../src/utils/api', () => ({
  authApi: { login: vi.fn(), loginWithX: vi.fn(), providers: vi.fn() }
}))

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('Sign in with X button (#830)', () => {
  it('shows next to GitHub when the server says X is set up', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: true })
    render(<LoginPage />)
    expect(await screen.findByRole('button', { name: 'Sign in with X' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in with GitHub' })).toBeTruthy()
  })

  it('does not show without the X keys, or when the providers call fails', async () => {
    for (const answer of [() => Promise.resolve({ github: true, x: false }), () => Promise.reject(new Error('offline'))]) {
      authApi.providers.mockImplementation(answer)
      render(<LoginPage />)
      await waitFor(() => expect(authApi.providers).toHaveBeenCalled())
      await Promise.resolve()
      expect(screen.queryByRole('button', { name: 'Sign in with X' })).toBeNull()
      cleanup()
    }
  })
})

describe('the clicked sign-in button alone shows loading (#965)', () => {
  beforeEach(() => {
    authApi.login.mockClear()
    authApi.loginWithX.mockClear()
  })

  const label = (name) => screen.getByText(name).closest('button')

  it('X click: X says Redirecting to X…, GitHub keeps its label and is disabled', async () => {
    localStorage.setItem(X_KNOWN_KEY, '1') // both real buttons paint at once (no held copy)
    authApi.providers.mockResolvedValue({ github: true, x: true })
    render(<LoginPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with X' }))
    expect(authApi.loginWithX).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Redirecting to X…')).toBeTruthy()
    expect(screen.queryByText('Redirecting to GitHub…')).toBeNull()
    expect(label('Sign in with GitHub').disabled).toBe(true)
    expect(label('Sign in with GitHub').getAttribute('aria-busy')).toBeNull()
  })

  it('GitHub click: GitHub says Redirecting to GitHub…, X keeps its label and is disabled', async () => {
    localStorage.setItem(X_KNOWN_KEY, '1') // both real buttons paint at once (no held copy)
    authApi.providers.mockResolvedValue({ github: true, x: true })
    render(<LoginPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with GitHub' }))
    expect(authApi.login).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Redirecting to GitHub…')).toBeTruthy()
    expect(screen.queryByText('Redirecting to X…')).toBeNull()
    expect(label('Sign in with X').disabled).toBe(true)
    expect(label('Sign in with X').getAttribute('aria-busy')).toBeNull()
  })
})

describe('both buttons together on first paint (#847)', () => {
  it('paints GitHub and X at once when the remembered answer says X is on', () => {
    localStorage.setItem(X_KNOWN_KEY, '1')
    authApi.providers.mockReturnValue(new Promise(() => {}))
    render(<LoginPage />)
    expect(screen.getByRole('button', { name: 'Sign in with GitHub' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in with X' })).toBeTruthy()
  })

  it('removes the X button when the server says x:false, and remembers that', async () => {
    localStorage.setItem(X_KNOWN_KEY, '1')
    authApi.providers.mockResolvedValue({ github: true, x: false })
    render(<LoginPage />)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Sign in with X' })).toBeNull())
    expect(localStorage.getItem(X_KNOWN_KEY)).toBe('0')
  })

  it('shows no X button when nothing is remembered and the server says x:false; the space is only held until then', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: false })
    render(<LoginPage />)
    // The held space is the reserve button: visibility hidden in the browser (jsdom has no CSS), so no one can use it.
    expect(screen.getByText('Sign in with X').closest('button').className).toContain('ui-button--reserve')
    expect(screen.getByText('Sign in with GitHub').closest('button').className).toContain('ui-button--reserve')
    await waitFor(() => expect(localStorage.getItem(X_KNOWN_KEY)).toBe('0'))
    expect(screen.queryByText('Sign in with X')).toBeNull()
  })

  it('holds both buttons together while nothing is remembered, shows both after x:true, and GitHub alone after the wait cap', async () => {
    const held = () => ['Sign in with GitHub', 'Sign in with X'].map((name) => screen.getByText(name).closest('button').className.includes('ui-button--reserve'))
    let answer
    authApi.providers.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    render(<LoginPage />)
    expect(held()).toEqual([true, true])
    await act(async () => answer({ github: true, x: true }))
    expect(held()).toEqual([false, false])
    cleanup()
    localStorage.clear() // the first visit again

    vi.useFakeTimers()
    authApi.providers.mockReturnValue(new Promise(() => {}))
    render(<LoginPage />)
    expect(held()).toEqual([true, true])
    await act(async () => { vi.advanceTimersByTime(PROVIDERS_WAIT_MS) })
    expect(screen.getByText('Sign in with GitHub').closest('button').className).not.toContain('ui-button--reserve')
    expect(screen.queryByText('Sign in with X')).toBeNull()
  })

  it('remembers x:true from the server for the next visit', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: true })
    render(<LoginPage />)
    expect(await screen.findByRole('button', { name: 'Sign in with X' })).toBeTruthy()
    expect(localStorage.getItem(X_KNOWN_KEY)).toBe('1')
  })
})

describe('the linked notice', () => {
  it('shows once after a link and removes the parameter from the address', async () => {
    window.history.replaceState(null, '', '/?linked=x')
    render(
      <ToastProvider>
        <LinkedNotice />
      </ToastProvider>
    )
    expect(await screen.findByText(LINKED_TEXT.x)).toBeTruthy()
    expect(LINKED_TEXT.x).toBe('Your X account is now linked to this account.')
    expect(window.location.search).toBe('')
  })

  it('shows nothing for an unknown or inherited key such as __proto__, and still clears it', async () => {
    for (const value of ['__proto__', 'constructor', 'toString', 'other']) {
      window.history.replaceState(null, '', `/?linked=${value}`)
      render(
        <ToastProvider>
          <LinkedNotice />
          <p>page</p>
        </ToastProvider>
      )
      expect(await screen.findByText('page')).toBeTruthy()
      expect(window.location.search).toBe('')
      expect(screen.queryByText(/is now linked/)).toBeNull()
      cleanup()
    }
  })
})

describe('the sign-in page pitch (#850)', () => {
  it('says what the product is in one tagline and three short points', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: false })
    const { container } = render(<LoginPage />)
    expect(await screen.findByText('Draft X threads. Nothing is posted to X.')).toBeTruthy()
    const points = [...container.querySelectorAll('.ui-hero__point')].map((el) => el.textContent)
    expect(points).toEqual(['Write from your AI app (MCP) or the API', 'Lock a draft: your browser encrypts it', 'Share with a link that expires'])
    for (const point of points) expect(point.length).toBeLessThanOrEqual(40)
    expect(container.querySelector('.ui-logo')).toBeTruthy()
    expect(container.querySelector('.ui-card')).toBeNull()
  })

  it('puts the logo and the app name in one row (#955)', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: false })
    const { container } = render(<LoginPage />)
    await screen.findByText('Draft X threads. Nothing is posted to X.')
    const brand = container.querySelector('.ui-hero__brand')
    expect(brand.querySelector('.ui-logo')).toBeTruthy()
    expect(brand.querySelector('h1.ui-hero__title').textContent).toBe('X Thread Draft Tool')
  })

  it('puts the GitHub and X marks on their buttons, hidden from screen readers', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: true })
    render(<LoginPage />)
    const x = await screen.findByRole('button', { name: 'Sign in with X' })
    const github = screen.getByRole('button', { name: 'Sign in with GitHub' })
    expect(github.querySelector('[data-brand="github"]').getAttribute('aria-hidden')).toBe('true')
    expect(x.querySelector('[data-brand="x"]').getAttribute('aria-hidden')).toBe('true')
  })

  it('never says the app posts to X, and has a quiet link for agent builders', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: false })
    const { container } = render(<LoginPage />)
    const link = await screen.findByRole('link', { name: 'For AI agents and developers' })
    expect(link.getAttribute('href')).toBe('/llms.txt')
    expect(container.textContent).not.toMatch(/posts? (it )?to X|publish to X/i)
  })
})

describe('the sign-in error text (#872)', () => {
  it('says "Failed to sign in" when the GitHub redirect throws without a message', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: false })
    authApi.login.mockImplementationOnce(() => {
      throw new Error('')
    })
    render(<LoginPage />)
    const user = (await import('@testing-library/user-event')).default.setup()
    await user.click(await screen.findByRole('button', { name: 'Sign in with GitHub' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to sign in')
  })
})
