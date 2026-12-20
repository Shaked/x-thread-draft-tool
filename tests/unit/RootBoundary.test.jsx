import { afterEach, describe, expect, it, vi } from 'vitest'
import { lazy, Suspense } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RootBoundary from '../../src/ui/RootBoundary.jsx'
import LoadBoundary from '../../src/ui/LoadBoundary.jsx'

const NOTICE = 'This part of the app could not load. A new version may be out: reload to get it.'

// A value of the wrong type from the server: React cannot draw an object as a child (#31 in production).
const BadTitle = () => <h1>{{ not: 'text' }}</h1>

describe('RootBoundary', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows the Reload notice when a render error reaches it, not an empty page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <RootBoundary>
        <BadTitle />
      </RootBoundary>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(NOTICE)
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(document.querySelector('.app')).not.toBeNull()
  })

  it('shows the Reload notice for an error in an effect too, and Reload reloads the page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reload = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload })
    const Effect = () => {
      throw new Error('effect failed')
    }
    render(
      <RootBoundary>
        <Effect />
      </RootBoundary>
    )
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Reload' }))
    // reloadToNewest: no service worker in jsdom, so it reloads at once (after its await).
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  // A lazy part's bug (not a failed load) is passed on by LoadBoundary; this boundary is what then catches it.
  it('catches a non-load error that LoadBoundary passes on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = lazy(() => Promise.resolve({ default: BadTitle }))
    render(
      <RootBoundary>
        <LoadBoundary>
          <Suspense fallback={<p>Loading</p>}>
            <Broken />
          </Suspense>
        </LoadBoundary>
      </RootBoundary>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(NOTICE)
  })

  it('renders its children when nothing fails', async () => {
    render(
      <RootBoundary>
        <p>Working app</p>
      </RootBoundary>
    )
    expect(await screen.findByText('Working app')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
