import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import LoginPage from '../../src/components/LoginPage.jsx'
import LinkedNotice, { LINKED_TEXT } from '../../src/components/LinkedNotice.jsx'
import { ToastProvider } from '../../src/ui/Toast.jsx'
import { authApi } from '../../src/utils/api'

vi.mock('../../src/utils/api', () => ({
  authApi: { login: vi.fn(), loginWithX: vi.fn(), providers: vi.fn() }
}))

afterEach(() => {
  cleanup()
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
  it('says what the product is now, in plain lines', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: false })
    render(<LoginPage />)
    expect(await screen.findByText(/Draft X threads on the web or from your AI app/)).toBeTruthy()
    expect(screen.getByText(/in English or Hebrew/)).toBeTruthy()
    expect(screen.getByText(/Connect your AI app as an MCP connector/)).toBeTruthy()
    expect(screen.getByText(/Agents can write, edit, share and export drafts through the API/)).toBeTruthy()
    expect(screen.getByText(/your browser encrypts it, and AI apps do not get what you wrote in it/)).toBeTruthy()
    expect(screen.getByText(/link that expires/)).toBeTruthy()
  })

  it('never says the app posts to X, and has a quiet link for agent builders', async () => {
    authApi.providers.mockResolvedValue({ github: true, x: false })
    const { container } = render(<LoginPage />)
    const link = await screen.findByRole('link', { name: 'For AI agents and developers' })
    expect(link.getAttribute('href')).toBe('/llms.txt')
    expect(container.textContent).not.toMatch(/posts? (it )?to X|publish to X/i)
  })
})
